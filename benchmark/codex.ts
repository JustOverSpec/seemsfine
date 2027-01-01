import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

type Session = {
  skills: string[]
  smidge: boolean
  model: string
  effort: string
  timeout: number
  record: (line: string) => void
  prompt?: string
  login?: typeof login
}

/** A generation that exhausted its own budget counts against the scenario's success rate. */
export class GenerationLimitError extends Error {}

export const codex = [
  'codex',
  'app-server',
  '-c',
  'cli_auth_credentials_store="ephemeral"',
  '-c',
  'skills.bundled.enabled=false',
  '-c',
  'web_search="disabled"',
  '--disable',
  'apps',
  '--disable',
  'plugins',
  '--disable',
  'remote_plugin',
  '--disable',
  'hooks',
  '--disable',
  'multi_agent',
  '--disable',
  'skill_mcp_dependency_install',
]

/** Only forward short-lived external credentials in memory. Never copy a login file or refresh token. */
export function login() {
  try {
    const path = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json')
    const { tokens } = JSON.parse(readFileSync(path, 'utf8'))

    if (
      typeof tokens?.access_token === 'string' &&
      tokens.access_token &&
      typeof tokens.account_id === 'string' &&
      tokens.account_id
    ) {
      return { accessToken: String(tokens.access_token), chatgptAccountId: String(tokens.account_id) }
    }
  } catch {
    // A parser error may quote a credential. Give the operator only the remedy.
  }

  throw new Error('Run codex login with ChatGPT and file-based credential storage on the host.')
}

/** Keep the pinned app server in the disposable container and secrets off disk, argv, and environment. */
export async function runCodex(command: string[], session: Session) {
  const [program, ...args] = command

  if (!program) throw new Error('Missing Codex command')

  const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  const messages = lines[Symbol.asyncIterator]()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill('SIGKILL')
    lines.close()
  }, session.timeout)
  let sequence = 0
  let credentials: ReturnType<typeof login> | undefined
  let response = ''
  let usage: Record<string, number> | undefined

  child.on('error', () => lines.close())
  child.stdin.on('error', () => lines.close())

  /** Never include a request body in errors. Sign-in travels only through this private pipe. */
  function send(message: object) {
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  /** Use sequential RPC calls so the preflight must finish before a turn can start. */
  async function request(method: string, params: object) {
    send({ id: ++sequence, method, params })

    while (true) {
      const { id, result, error } = await read()

      if (id !== sequence) continue
      if (error || !result) throw new Error(`Codex rejected ${method}`)

      return result
    }
  }

  /** Do not forward a stale token on 401 or silently switch accounts mid-benchmark. */
  async function read() {
    const { value, done } = await messages.next()

    if (timedOut) throw new DOMException('Codex timed out', 'TimeoutError')
    if (done) throw new Error('Codex exited before completing the session')

    let message: ReturnType<typeof JSON.parse>

    try {
      message = JSON.parse(value)
    } catch {
      throw new Error('Malformed Codex event')
    }

    if (message.method === 'account/chatgptAuthTokens/refresh') {
      const next = session.login?.()

      if (
        !next ||
        !credentials ||
        next.chatgptAccountId !== credentials.chatgptAccountId ||
        next.accessToken === credentials.accessToken
      ) {
        throw new Error('ChatGPT credentials expired. Refresh the host session with codex login.')
      }
      credentials = next
      send({ id: message.id, result: next })

      return {}
    }
    if (message.id != null && message.method) throw new Error('Unexpected interactive Codex request')

    return message
  }

  /** Record allowlisted metadata, excluding model text, shell output, MCP arguments and tool results. */
  function record(type: string, data = {}) {
    let event = JSON.stringify({ type, timestamp: Date.now(), ...data })

    if (credentials) {
      event = event
        .replaceAll(credentials.accessToken, '[redacted]')
        .replaceAll(credentials.chatgptAccountId, '[redacted]')
    }
    session.record(event)
  }

  try {
    const init = await request('initialize', {
      clientInfo: { name: 'spanner', version: '1' },
      capabilities: { experimentalApi: true },
    })

    send({ method: 'initialized' })
    if (init.codexHome !== '/home/node/.codex') throw new Error('Unexpected Codex home')
    if (session.prompt) {
      credentials = session.login?.()
      if (!credentials) throw new Error('Missing ChatGPT login')
      await request('account/login/start', { type: 'chatgptAuthTokens', ...credentials })
    }

    const { data } = await request('skills/list', { forceReload: true })
    const [entry] = data
    const skills = entry?.skills.map((skill: { name: string; enabled: boolean }) => skill.enabled && skill.name).sort()

    if (
      data.length !== 1 ||
      entry.cwd !== '/app' ||
      entry.errors.length ||
      JSON.stringify(skills) !== JSON.stringify(session.skills.toSorted())
    ) {
      throw new Error('Unexpected skills in Codex session')
    }

    const inventory = await request('mcpServerStatus/list', {})
    const [server] = inventory.data

    if (
      inventory.nextCursor ||
      inventory.data.length !== Number(session.smidge) ||
      (session.smidge && (server.name !== 'smidge' || !server.tools?.get_component || server.toolsError))
    ) {
      throw new Error('Unexpected or unavailable MCP catalogue')
    }

    // Docker is the isolation boundary. Stock Docker cannot create a nested Linux user namespace.
    const start = await request('thread/start', {
      model: session.model,
      cwd: '/app',
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
      ephemeral: true,
      allowProviderModelFallback: false,
    })

    if (start.instructionSources.length || start.model !== session.model || start.cwd !== '/app') {
      throw new Error('Unexpected Codex instructions, model or workspace')
    }
    if (!session.prompt) return

    send({
      method: 'turn/start',
      id: ++sequence,
      params: { threadId: start.thread.id, effort: session.effort, input: [{ type: 'text', text: session.prompt }] },
    })

    while (true) {
      const { method, params, error, id } = await read()

      if (id === sequence && error) throw new Error('Codex rejected turn/start')
      if (method === 'model/rerouted') throw new Error('Codex switched models')
      if (method === 'turn/started') record('turn.started')
      if (method === 'thread/tokenUsage/updated') {
        const total = params.tokenUsage.total

        usage = {
          input_tokens: total.inputTokens,
          output_tokens: total.outputTokens,
          cached_input_tokens: total.cachedInputTokens,
          reasoning_output_tokens: total.reasoningOutputTokens,
        }
        record('usage.updated', { usage })
      }
      if (method === 'item/completed') {
        const { type, status, command, exitCode, server, tool, text } = params.item

        if (type === 'agentMessage') response = text
        if (type === 'commandExecution') {
          record('item.completed', { item: { type: 'command_execution', status, exit_code: exitCode, command } })
        } else if (type === 'mcpToolCall') {
          record('item.completed', { item: { type: 'mcp_tool_call', status, server, tool } })
        } else if (type === 'fileChange' || type === 'imageView' || type === 'webSearch') {
          record('item.completed', {
            item: { type: type.replace(/[A-Z]/g, (letter: string) => `_${letter.toLowerCase()}`), status },
          })
        }
      }
      if (method === 'turn/completed') {
        if (params.turn.status !== 'completed') {
          const reason = params.turn.error?.codexErrorInfo

          record('turn.failed', { usage })
          if (reason === 'contextWindowExceeded' || reason === 'sessionBudgetExceeded') {
            throw new GenerationLimitError(`Generation limit reached (${reason}).`)
          }
          throw new Error('Codex turn failed or was interrupted. Check host login, model and quota.')
        }
        record('turn.completed', { usage })

        return response
      }
    }
  } finally {
    clearTimeout(timer)
    child.stdin.end()
    child.kill()
    lines.close()
  }
}
