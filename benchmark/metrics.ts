import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

import type { Acceptance } from './spanner/acceptance.ts'
import type { Scenario } from './spanner/scenarios.ts'

export type Attempt = {
  id: string
  scenario: Scenario
  repeat: number
  durationMs: number
  status: 'completed' | 'timeout' | 'infrastructure' | 'failed'
  error?: string
  model: string
  effort: string
  codexVersion: string
  seemsfineRevision?: string
  smidgeRevision?: string
  promptHash: string
  image: string
  skills: string[]
  verification?: { build: boolean; typecheck: boolean; test: boolean }
}

/** Usage is billed per turn. Cached input and reasoning output are already in the two totals. */
function trace(path: string, enabled: string[]) {
  const timeline: string[] = []
  const skillsRead = new Set<string>()
  const mcpCalls: string[] = []
  let failedCommands = 0
  let started: number | undefined
  const tokens = { input: 0, cached: 0, output: 0, reasoning: 0, total: 0 }
  let complete = false
  let snapshot: typeof tokens | null = null
  const data = existsSync(path) ? readFileSync(path, 'utf8') : ''

  for (const line of data.split('\n')) {
    if (!line.trim()) continue

    let event = null

    try {
      event = JSON.parse(line)
    } catch {
      complete = false
      continue
    }
    if (event?.type === 'turn.started') {
      started = event.timestamp
      complete = false
    }
    if (event?.type === 'item.completed') {
      const item = event.item
      const elapsed =
        started !== undefined && Number.isFinite(event.timestamp)
          ? `+${((event.timestamp - started) / 1000).toFixed(1)}s · `
          : ''

      if (item?.type === 'command_execution') {
        const failed = item.status === 'failed' || item.exit_code !== 0
        const reads: string[] = []

        if (failed) failedCommands++

        // This is evidence of a likely read, not proof that the model followed the instructions.
        for (const segment of String(item.command).split(/[;&|\n]/)) {
          if (failed || !/(?:^|[\s'"])(?:cat|bat|head|tail|sed|less|more|awk|rg|grep)\s/.test(segment)) continue

          for (const name of enabled) {
            if (!segment.includes(`/${name}/SKILL.md`)) continue

            skillsRead.add(name)
            reads.push(name)
          }
        }
        timeline.push(elapsed + (failed ? 'Command failed' : reads.length ? `Read ${reads.join(', ')}` : 'Command'))
      } else if (item?.type === 'mcp_tool_call') {
        const tool = `${item.server}.${item.tool}`

        mcpCalls.push(tool)
        timeline.push(elapsed + tool + (item.status === 'failed' ? ' failed' : ''))
      } else if (['web_search', 'file_change', 'collab_tool_call', 'image_view'].includes(item?.type)) {
        timeline.push(elapsed + item.type.replaceAll('_', ' '))
      }
    }
    if (!['turn.completed', 'turn.failed', 'usage.updated'].includes(event?.type)) continue

    const usage = event.usage

    complete = false
    if (!Number.isSafeInteger(usage?.input_tokens) || !Number.isSafeInteger(usage?.output_tokens)) continue
    snapshot = {
      input: usage.input_tokens,
      cached: usage.cached_input_tokens ?? 0,
      output: usage.output_tokens,
      reasoning: usage.reasoning_output_tokens ?? 0,
      total: usage.input_tokens + usage.output_tokens,
    }
    if (event.type !== 'turn.completed') continue
    complete = true
    tokens.input += snapshot.input
    tokens.cached += snapshot.cached
    tokens.output += snapshot.output
    tokens.reasoning += snapshot.reasoning
    tokens.total += snapshot.total
    snapshot = null
  }

  return {
    tokens: complete ? tokens : snapshot,
    partialUsage: !complete && !!snapshot,
    toolCalls: timeline.length,
    timeline,
    skillsRead: [...skillsRead],
    failedCommands,
    mcpCalls,
  }
}

/** Skip generated trees and links, including links back to the benchmark host. */
function source(app: string, scenario: Scenario) {
  if (!lstatSync(app, { throwIfNoEntry: false })?.isDirectory())
    return { lines: null, dependencies: null, stackMatches: false }

  const dependencies = new Set<string>()
  const folders = [app]
  let lines = 0
  let valid = true
  let manifestFound = false

  for (const folder of folders) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = join(folder, entry.name)

      if (
        entry.isDirectory() &&
        !['.git', '.runtime', 'node_modules', 'build', 'dist', 'coverage', 'vendor'].includes(entry.name)
      ) {
        folders.push(file)
      }
      if (!entry.isFile()) continue
      if (entry.name === 'package.json') {
        try {
          const manifest = JSON.parse(readFileSync(file, 'utf8'))

          manifestFound = true

          for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }))
            dependencies.add(name)
        } catch {
          valid = false
        }
      } else if (/\.(?:[cm]?[jt]sx?|css|html|sql)$/.test(entry.name)) {
        lines += readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.trim()).length
      }
    }
  }

  const stackMatches =
    valid &&
    manifestFound &&
    dependencies.has('seemsfine') === (scenario !== 'codex') &&
    dependencies.has('@justoverspec/smidge') === (scenario === 'smidge')

  return { lines, dependencies: valid ? dependencies.size : null, stackMatches }
}

const Checkpoint: z.ZodType<Acceptance> = z.object({
  complete: z.boolean(),
  checks: z.array(
    z.object({
      name: z.string(),
      passed: z.boolean(),
      detail: z.string().optional(),
    }),
  ),
  consoleErrors: z.array(z.string()),
  screenshots: z.record(z.string(), z.string()),
  videos: z.array(z.string()),
})

/** Reject interrupted or malformed evidence before scoring so other attempts remain usable. */
export function checkpoint(file: string): Acceptance {
  const empty: Acceptance = { complete: false, checks: [], consoleErrors: [], screenshots: {}, videos: [] }

  if (!existsSync(file)) return empty

  try {
    return Checkpoint.safeParse(JSON.parse(readFileSync(file, 'utf8'))).data ?? empty
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error

    return empty
  }
}

/** Persist each result beside its artifacts so comparisons can be checked against the raw evidence. */
export function measure(runDir: string, attempt: Attempt) {
  const path = join(runDir, attempt.id)
  const acceptance = checkpoint(join(path, 'acceptance.json'))
  const app = source(join(path, 'app'), attempt.scenario)
  const success =
    app.stackMatches &&
    attempt.status === 'completed' &&
    Boolean(attempt.verification?.build && attempt.verification.typecheck && attempt.verification.test) &&
    acceptance.complete &&
    acceptance.checks.length > 0 &&
    acceptance.checks.every((check) => check.passed)
  const result = {
    ...attempt,
    artifacts: [
      'metrics.json',
      ...['events.jsonl', 'app/', 'acceptance.json', 'prompt.md'].filter((file) => existsSync(join(path, file))),
    ],
    ...app,
    ...trace(join(path, 'events.jsonl'), attempt.skills),
    acceptance,
    success,
  }

  writeFileSync(join(path, 'metrics.json'), JSON.stringify(result, null, 2))

  return result
}
