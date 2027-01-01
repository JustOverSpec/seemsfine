import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import type { Attempt } from './report.ts'
import type { Scenario } from './spanner/scenarios.ts'
import { codex, GenerationLimitError, login, runCodex } from './codex.ts'
import { checkpoint } from './metrics.ts'
import { writeReport } from './report.ts'
import { promptFor, scenarios } from './spanner/scenarios.ts'

const help = `bun run benchmark [--repeat N] [--model NAME] [--effort LEVEL] [--smidge PATH] [--timeout SECONDS] [--smoke]
Run all three Spanner scenarios once per repetition. --smoke checks isolation without authentication or generation.`

/** Reject ambiguous limits before starting a container or using a model. */
function limit(name: string, value: string) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483) throw new Error(`Invalid --${name}: ${value}`)

  return Number(value)
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    help: { type: 'boolean' },
    smoke: { type: 'boolean' },
    repeat: { type: 'string', default: '1' },
    timeout: { type: 'string', default: '1800' },
    model: { type: 'string', default: 'gpt-6.3-astra' },
    effort: { type: 'string', default: 'medium' },
    smidge: { type: 'string' },
  },
})

if (values.help) {
  console.log(help)
  process.exit(0)
}

const repeat = limit('repeat', values.repeat)
const timeout = limit('timeout', values.timeout) * 1000

const root = resolve(import.meta.dir, '..')
const evaluator = join(import.meta.dir, 'spanner', 'acceptance.ts')
const common = ['src', 'skills', 'README.md', 'LICENSE', 'package.json', 'bun.lock']

/** Use explicit argv and stdin for both program sources and immutable Git snapshots. */
function command(argv: string[], input?: Buffer) {
  const [program, ...args] = argv

  if (!program) throw new Error('Missing benchmark command')

  const result = spawnSync(program, args, { input, timeout: 600000, maxBuffer: 64 << 20 })

  if (result.status !== 0) {
    const detail = result.stderr
      ?.toString()
      .replace(/(:\/\/)[^\s/]+@/g, '$1[redacted]@')
      .slice(-1000)

    throw new Error(`${argv[0]} ${argv[1]} failed: ${result.error?.message || detail || result.status}`)
  }

  return result.stdout
}

/** Resolve repository inputs once, even if another process updates a checkout between repetitions. */
function snapshot(path: string, files: string[]) {
  const git = ['git', '-C', path]
  const revision = command([...git, 'rev-parse', '--verify', 'HEAD'])
    .toString()
    .trim()
  const archive = command([...git, 'archive', revision, ...common, ...files])
  const names = command([...git, 'ls-tree', '-r', '--name-only', revision, 'skills'])
    .toString()
    .split('\n')
  const skills = names.filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file)).map((file) => file.slice(7, -9))

  if (!skills.length) throw new Error(`Missing product skills in ${path}`)

  return { revision, archive, skills }
}

/** Keep every scenario in each round, with no ordering advantage from fixed execution slots. */
function shuffled() {
  const order = [...scenarios]

  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const [selected] = order.splice(j, 1)

    if (selected) order.splice(i, 0, selected)
  }

  return order
}

/** Materialize only public package inputs in the disposable container. No host checkout is mounted. */
function supply(container: string, name: 'seemsfine' | 'smidge', archive: Buffer) {
  const directory = `/packages/${name}`
  const setup = [
    'export BUN_INSTALL_CACHE_DIR=/tmp/build-cache npm_config_cache=/tmp/npm-build-cache',
    `mkdir -p ${directory}`,
    `cd ${directory}`,
    'tar -xf -',
    'cp -r skills/. "$HOME/.agents/skills/"',
    ...(name === 'smidge' ? ['bun install --frozen-lockfile', 'bun run build'] : []),
    'npm pack --ignore-scripts --silent > /tmp/packed',
    `mv "$(cat /tmp/packed)" /packages/${name}.tgz`,
    'rm /tmp/packed',
    'rm -rf /tmp/build-cache /tmp/npm-build-cache',
  ]

  command(['docker', 'exec', '-i', container, 'sh', '-ec', setup.join('\n')], archive)
}

let activeContainer: string | undefined

/** Stop the running agent on cancellation before another scenario can consume tokens. */
function interrupt(signal: NodeJS.Signals) {
  try {
    if (activeContainer) command(['docker', 'rm', '-f', activeContainer])
  } finally {
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
}

process.once('SIGINT', interrupt)
process.once('SIGTERM', interrupt)

/** Copy only regular files after stopping generated processes. Links must not resolve against the host. */
function collect(container: string, path: '/app' | '/output', destination: string) {
  command(['docker', 'restart', '--time', '0', container])

  const snapshot = `/tmp/${crypto.randomUUID()}`
  const selection =
    path === '/app'
      ? String.raw`\( -name .git -o -name node_modules -o -name dist -o -name build -o -name coverage -o -name .runtime \) -prune -o -type f ! -name '*.sqlite*' ! -name '*.db*' ! -name '.env'`
      : String.raw`-type f \( -path './acceptance.json' -o -path './screenshots/*.png' -o -path './videos/*.webm' \)`

  command([
    'docker',
    'exec',
    '-w',
    path,
    container,
    'sh',
    '-ec',
    `mkdir ${snapshot}; find . ${selection} -exec cp --parents -t ${snapshot} -- {} +`,
  ])
  mkdirSync(destination, { recursive: true })
  command(['docker', 'cp', `${container}:${snapshot}/.`, destination])
}

/** Verify the generated project independently, then introduce the browser checks only after generation. */
function evaluate(container: string, destination: string, result: Attempt) {
  const exec = ['docker', 'exec', container]

  /** Bound each command inside Docker. Killing only the client leaves the app running. */
  function check(...args: string[]) {
    const outcome = spawnSync('docker', ['exec', container, 'timeout', '--kill-after=5', '300', ...args], {
      timeout: 330000,
      stdio: 'ignore',
    })

    if (outcome.error || outcome.status === null || outcome.status === 125)
      throw new Error('Docker verification failed')

    return outcome.status === 0
  }

  if (!check('bun', 'install')) {
    result.status = 'failed'
    result.error = 'Application installation failed'

    return
  }
  result.verification = {
    build: check('bun', 'run', 'build'),
    typecheck: check('bun', 'run', 'typecheck'),
    test: check('bun', 'test'),
  }

  command(['docker', 'cp', join(run, 'spanner'), `${container}:/benchmark/spanner`])
  command([...exec, 'sh', '-ec', 'test ! -e "$CODEX_HOME/auth.json"'])
  const evaluated = check('bun', '/benchmark/spanner/acceptance.ts', '/output')

  collect(container, '/output', destination)
  if (evaluated) {
    result.status = 'completed'
  } else {
    const { checks } = checkpoint(join(destination, 'acceptance.json'))

    result.status = checks.some((item) => !item.passed) ? 'failed' : 'infrastructure'
    result.error = result.status === 'failed' ? 'Application failed acceptance' : 'Browser evaluation failed'
  }
}

if (!values.smoke) login()

const primary =
  command(['git', '-C', root, 'worktree', 'list', '--porcelain'])
    .toString()
    .split('\n')[0]
    ?.slice('worktree '.length) ?? root
const seemsfine = snapshot(root, ['docs/pages'])
const smidge = snapshot(resolve(values.smidge ?? join(dirname(primary), 'smidge')), [
  'index.html',
  'public',
  'tsconfig.json',
  'tsconfig.build.json',
  'vite.config.ts',
])
const playwright = JSON.parse(readFileSync(join(root, 'node_modules/playwright/package.json'), 'utf8')).version
const image = command(
  ['docker', 'build', '-q', '--build-arg', `PLAYWRIGHT_VERSION=${playwright}`, '-'],
  readFileSync(join(import.meta.dir, 'Dockerfile')),
)
  .toString()
  .trim()
const run = join(
  root,
  '.runtime',
  'benchmark',
  `${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID().slice(0, 8)}`,
)
const attempts: Attempt[] = []

if (!values.smoke) {
  mkdirSync(run, { recursive: true })
  mkdirSync(join(run, 'spanner'))
  writeFileSync(join(run, 'spanner', 'acceptance.ts'), readFileSync(evaluator))
  writeFileSync(
    join(run, 'settings.json'),
    JSON.stringify(
      { ...values, image, playwright, smidgeRevision: smidge.revision, seemsfineRevision: seemsfine.revision },
      null,
      2,
    ),
  )
  console.log(run)
}

/** Acquire the same pinned tools for each invocation, then let only that scenario's skills and MCP through. */
async function attempt(scenario: Scenario, round: number) {
  const id = String(attempts.length + 1).padStart(2, '0')
  const destination = join(run, id)
  const prompt = promptFor(scenario)
  const container = `spanner-${crypto.randomUUID()}`
  const skills = [...(scenario === 'codex' ? [] : seemsfine.skills), ...(scenario === 'smidge' ? smidge.skills : [])]
  const result: Attempt = {
    id,
    scenario,
    repeat: round,
    status: 'infrastructure',
    durationMs: 0,
    model: values.model,
    effort: values.effort,
    promptHash: new Bun.CryptoHasher('sha256').update(prompt).digest('hex'),
    image,
    skills,
    codexVersion: 'unknown',
    seemsfineRevision: scenario === 'codex' ? undefined : seemsfine.revision,
    smidgeRevision: scenario === 'smidge' ? smidge.revision : undefined,
  }
  const exec = ['docker', 'exec', container]
  let captureStarted = false
  let cleanupFailed = false

  console.log(`Round ${round}: ${scenario}`)
  if (!values.smoke) {
    mkdirSync(destination)
    writeFileSync(join(destination, 'prompt.md'), prompt)
    writeFileSync(join(destination, 'events.jsonl'), '')
  }

  try {
    command([
      'docker',
      'run',
      '--name',
      container,
      '--init',
      '-d',
      '--memory',
      '4g',
      '--pids-limit',
      '512',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      image,
    ])
    activeContainer = container

    const child = ['docker', 'exec', '-i', container, ...codex]

    command([
      ...exec,
      'sh',
      '-ec',
      'test -w /app && test -z "$(ls -A /app | grep -v ^\\.git$)" && test ! -e "$CODEX_HOME/auth.json"',
    ])
    result.codexVersion = command([...exec, 'codex', '--version'])
      .toString()
      .trim()
    if (scenario !== 'codex') supply(container, 'seemsfine', seemsfine.archive)
    if (scenario === 'smidge') {
      supply(container, 'smidge', smidge.archive)
      child.push('-c', 'mcp_servers.smidge={command="bun", args=["/packages/smidge/dist/cli.js","mcp"], required=true}')
    }

    if (!values.smoke) {
      for (const name of ['seemsfine', 'smidge']) {
        if (scenario === 'codex' || (scenario !== 'smidge' && name === 'smidge')) continue
        command(['docker', 'cp', `${container}:/packages/${name}.tgz`, join(destination, `${name}.tgz`)])
      }
    }
    const started = performance.now()

    try {
      await runCodex(child, {
        skills,
        smidge: scenario === 'smidge',
        model: values.model,
        effort: values.effort,
        timeout,
        ...(values.smoke ? {} : { prompt, login }),
        record: (line) => appendFileSync(join(destination, 'events.jsonl'), `${line}\n`),
      })
    } finally {
      result.durationMs = Math.round(performance.now() - started)
    }

    if (values.smoke) {
      console.log(`Preflight passed: ${scenario} [${skills.join(', ')}]`)
    } else {
      captureStarted = true
      collect(container, '/app', join(destination, 'app'))
      evaluate(container, destination, result)
    }
  } catch (error) {
    if (values.smoke) throw error
    result.error = error instanceof Error ? error.message : 'Unexpected benchmark failure'
    if (error instanceof GenerationLimitError) result.status = 'failed'
    if (error instanceof DOMException && error.name === 'TimeoutError') result.status = 'timeout'
    console.error(result.error)
  } finally {
    if (activeContainer) {
      try {
        if (!values.smoke && !captureStarted && result.durationMs) collect(container, '/app', join(destination, 'app'))
      } catch {
        result.error = `${result.error}. Failed to recover partial source.`
      }
      try {
        command(['docker', 'rm', '-f', container])
        activeContainer = undefined
      } catch {
        cleanupFailed = true
        result.error = `${result.error ?? ''} Failed to remove ${container}.`.trim()
      }
    }
  }

  if (!values.smoke) {
    attempts.push(result)
    await writeReport(run, attempts)
  }
  if (cleanupFailed) throw new Error(result.error)
}

for (let round = 1; round <= repeat; round++) {
  for (const scenario of shuffled()) await attempt(scenario, round)
}
