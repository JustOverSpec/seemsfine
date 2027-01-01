import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Attempt } from '../../benchmark/report.ts'
import { writeReport } from '../../benchmark/report.ts'

const attempt: Attempt = {
  id: '01',
  scenario: 'smidge',
  repeat: 1,
  status: 'completed',
  verification: { build: true, typecheck: true, test: true },
  durationMs: 90000,
  model: 'test',
  effort: 'medium',
  codexVersion: '1',
  promptHash: 'abc',
  image: 'sha256:demo',
  skills: ['smidge-ui', 'smidge-design'],
}

/** Give every report a separate workspace so a prior run cannot supply missing evidence. */
function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'spanner-report-'))

  return {
    root,
    [Symbol.dispose]() {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

/** Reproduce the on-disk handoff between the runner and the report. */
function record(root: string, id: string, events: unknown[], passed = true) {
  const path = join(root, id)

  mkdirSync(join(path, 'app'), { recursive: true })
  writeFileSync(
    join(path, 'app/package.json'),
    JSON.stringify({ dependencies: { seemsfine: '*', '@justoverspec/smidge': '*' } }),
  )
  writeFileSync(join(path, 'events.jsonl'), events.map((event) => JSON.stringify(event)).join('\n'))
  writeFileSync(
    join(path, 'acceptance.json'),
    JSON.stringify({
      complete: true,
      checks: [{ name: 'Seed totals', passed }],
      consoleErrors: [],
      screenshots: {},
      videos: [],
    }),
  )
}

/** Include cached and reasoning subsets to expose accidental double counting. */
function completion(input: number) {
  return {
    type: 'turn.completed',
    usage: { input_tokens: input, cached_input_tokens: 5, output_tokens: 10, reasoning_output_tokens: 2 },
  }
}

test('count completed turns once and retain usage breakdowns for each attempt', async () => {
  using run = workspace()

  record(run.root, '01', [{ type: 'turn.started' }, completion(40), completion(100)])
  await writeReport(run.root, [attempt])

  const result = JSON.parse(readFileSync(join(run.root, '01/metrics.json'), 'utf8'))

  expect(result.tokens).toEqual({ input: 140, cached: 10, output: 20, reasoning: 4, total: 160 })
  expect(result.success).toBe(true)
})

test('retain missing or truncated attempts without reporting invented zeros or partial totals', async () => {
  using run = workspace()

  mkdirSync(join(run.root, '01'))
  record(run.root, '02', [completion(40), { type: 'turn.started' }])
  writeFileSync(join(run.root, '02/events.jsonl'), '\n{"type":', { flag: 'a' })
  await writeReport(run.root, [
    { ...attempt, status: 'infrastructure' },
    { ...attempt, id: '02', status: 'timeout' },
  ])

  const html = readFileSync(join(run.root, 'report.html'), 'utf8')

  expect(html).not.toContain('href="01/app/"')
  expect(html).not.toContain('href="01/events.jsonl"')
  expect(html).toContain('href="02/app/"')

  for (const id of ['01', '02']) {
    const result = JSON.parse(readFileSync(join(run.root, id, 'metrics.json'), 'utf8'))

    expect(result.tokens).toBeNull()
    expect(result.success).toBe(false)
  }
})

test('report tools, observed skill reads, failed commands and build outcomes from independent evidence', async () => {
  using run = workspace()
  const read = { type: 'command_execution', command: "bash -lc 'cat /skills/smidge-ui/SKILL.md'", exit_code: 0 }
  const mcp = { type: 'mcp_tool_call', server: 'smidge', tool: 'get_page' }

  record(run.root, '01', [
    { type: 'turn.started', timestamp: 11000 },
    { type: 'item.started', item: read },
    { type: 'item.completed', timestamp: 13500, item: read },
    { type: 'item.completed', item: { ...read, command: 'cat /skills/smidge-design/SKILL.md', exit_code: 1 } },
    { type: 'item.completed', item: { ...read, command: 'echo /skills/smidge-design/SKILL.md' } },
    { type: 'item.completed', item: mcp },
    { type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
    completion(20),
  ])
  await writeReport(run.root, [{ ...attempt, verification: { build: true, typecheck: false, test: true } }])

  const result = JSON.parse(readFileSync(join(run.root, '01/metrics.json'), 'utf8'))

  expect(result.success).toBe(false)
  expect(result.toolCalls).toBe(4)
  expect(result.failedCommands).toBe(1)
  expect(result.skillsRead).toEqual(['smidge-ui'])
  expect(result.mcpCalls).toEqual(['smidge.get_page'])
  expect(result.timeline).toHaveLength(4)
  expect(result.timeline[0]).toBe('+2.5s · Read smidge-ui')
})

test('measure nonblank application source and unique direct dependencies without following symlinks', async () => {
  using run = workspace()

  record(run.root, '01', [completion(40)])
  const app = join(run.root, '01/app')

  mkdirSync(join(app, 'src'), { recursive: true })
  mkdirSync(join(app, 'dist'))
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ dependencies: { react: '19' }, devDependencies: { typescript: '*' } }),
  )
  writeFileSync(join(app, 'src/ui.tsx'), 'render()\n  \nstart()')
  writeFileSync(join(app, 'src/ui.css'), 'button {}')
  writeFileSync(join(app, 'dist/ignore.js'), 'skip()')
  symlinkSync(join(app, 'src'), join(app, 'other'))
  await writeReport(run.root, [attempt])

  const result = JSON.parse(readFileSync(join(run.root, '01/metrics.json'), 'utf8'))

  expect(result.lines).toBe(3)
  expect(result.dependencies).toBe(2)
})

test('compare successful and failed attempts without scoring infrastructure outages as app failures', async () => {
  using run = workspace()

  record(run.root, '01', [completion(90)])
  record(run.root, '02', [completion(190)], false)
  record(run.root, '03', [completion(40)])
  record(run.root, '04', [completion(20)])
  writeFileSync(join(run.root, '04/app/package.json'), '{}')
  const attempts: Attempt[] = [
    attempt,
    { ...attempt, id: '02', repeat: 2, durationMs: 30000 },
    { ...attempt, id: '03', repeat: 3, status: 'infrastructure' },
    { ...attempt, id: '04', scenario: 'codex' },
  ]

  await writeReport(run.root, attempts)
  const summary = JSON.parse(readFileSync(join(run.root, 'summary.json'), 'utf8'))

  expect(summary.attempts).toHaveLength(4)
  expect(summary.groups[0]).toMatchObject({
    scenario: 'smidge',
    label: 'A',
    scored: 2,
    successes: 1,
    infrastructure: 1,
    successRate: 0.5,
    checksPassed: 1,
    checksRun: 2,
    tokensPerSuccess: 300,
    tokens: { median: 150, min: 100, max: 200 },
    durationMs: { median: 60000, min: 30000, max: 90000 },
  })
  expect(summary.groups[1]).toMatchObject({ label: 'B', tokensPerSuccess: 30 })
  const csv = readFileSync(join(run.root, 'summary.csv'), 'utf8').trim().split('\n')

  expect(csv).toHaveLength(5)
  expect(csv[0]).toContain('totalTokens')
  expect(csv[1]).toContain('smidge')
})

test('treat snapshots as cumulative and preserve partial usage outside efficiency comparisons', async () => {
  using run = workspace()
  const snapshot = { ...completion(40), type: 'usage.updated' }

  record(run.root, '01', [snapshot, { ...completion(50), type: 'usage.updated' }])
  record(run.root, '02', [snapshot, completion(100)])
  record(run.root, '03', [{ ...completion(90), type: 'turn.failed' }])
  await writeReport(run.root, [
    { ...attempt, status: 'timeout' },
    { ...attempt, id: '02', repeat: 2 },
    { ...attempt, id: '03', repeat: 3, status: 'failed' },
  ])
  const summary = JSON.parse(readFileSync(join(run.root, 'summary.json'), 'utf8'))

  expect(summary.attempts[0]).toMatchObject({ partialUsage: true, tokens: { total: 60 } })
  expect(summary.attempts[1]).toMatchObject({ partialUsage: false, tokens: { total: 110 } })
  expect(summary.attempts[2]).toMatchObject({ partialUsage: true, tokens: { total: 100 } })
  expect(summary.groups[0].tokensPerSuccess).toBeNull()
})

test('partial acceptance and missing verification cannot count as one-shot successes', async () => {
  using run = workspace()

  record(run.root, '01', [completion(10)])
  record(run.root, '02', [completion(10)])
  const path = join(run.root, '01/acceptance.json')

  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), complete: false }))
  await writeReport(run.root, [attempt, { ...attempt, id: '02', repeat: 2, verification: undefined }])

  const summary = JSON.parse(readFileSync(join(run.root, 'summary.json'), 'utf8'))

  expect(summary.groups[0].successes).toBe(0)
  expect(summary.groups[0].tokensPerSuccess).toBeNull()
})

test('build a blind local report without executing application output or loading arbitrary URLs', async () => {
  using run = workspace()
  const message = '</details><script>alert(1)</script>'

  record(run.root, '01', [completion(30)])
  writeFileSync(
    join(run.root, '01/acceptance.json'),
    JSON.stringify({
      complete: true,
      checks: [{ name: 'Vehicle', passed: false, detail: message }],
      consoleErrors: [message],
      screenshots: { 'desktop/dashboard': 'screenshots/dashboard.png', 'mobile/garage': 'https://evil.invalid/a.png' },
      videos: ['videos/test.webm', '../evil.webm', 'javascript:alert(1)'],
    }),
  )
  await writeReport(run.root, [{ ...attempt, error: message }])
  const html = readFileSync(join(run.root, 'report.html'), 'utf8')

  expect(html).toContain('Reveal scenarios')
  expect(html).toContain('01/screenshots/dashboard.png')
  expect(html).toContain('01/videos/test.webm')
  expect(html).toContain('01/metrics.json')
  expect(html).toContain('&lt;script&gt;')
  expect(html).not.toContain(message)
  expect(html).not.toContain('evil.')
  expect(html).not.toContain('javascript:')
})

test('reject passing apps that declare a different product combination', async () => {
  using run = workspace()

  record(run.root, '01', [completion(10)])
  record(run.root, '02', [completion(10)])
  record(run.root, '03', [completion(10)])
  writeFileSync(join(run.root, '01/app/package.json'), '{}')
  writeFileSync(join(run.root, '02/app/package.json'), '{"dependencies":{"seemsfine":"*"}}')
  await writeReport(run.root, [
    attempt,
    { ...attempt, id: '02', scenario: 'seemsfine' },
    { ...attempt, id: '03', scenario: 'codex' },
  ])

  const summary = JSON.parse(readFileSync(join(run.root, 'summary.json'), 'utf8'))

  expect(summary.attempts.map((row: { success: boolean }) => row.success)).toEqual([false, true, false])
})

test('an interrupted acceptance write cannot prevent other applications from being compared', async () => {
  using run = workspace()

  record(run.root, '01', [completion(10)])
  record(run.root, '02', [completion(20)])
  writeFileSync(join(run.root, '01/acceptance.json'), '{"checks":[')
  await writeReport(run.root, [
    { ...attempt, status: 'timeout' },
    { ...attempt, id: '02', repeat: 2 },
  ])
  const summary = JSON.parse(readFileSync(join(run.root, 'summary.json'), 'utf8'))

  expect(summary.attempts[0].acceptance.complete).toBe(false)
  expect(summary.attempts[1].success).toBe(true)
})

test('invalid acceptance fields cannot claim success or interrupt the remaining comparisons', async () => {
  using run = workspace()

  record(run.root, '01', [completion(10)])
  record(run.root, '02', [completion(20)])
  record(run.root, '03', [completion(30)])
  const file = join(run.root, '01/acceptance.json')
  const invalid = JSON.parse(readFileSync(file, 'utf8'))

  invalid.checks[0].passed = 'false'
  writeFileSync(file, JSON.stringify(invalid))
  writeFileSync(join(run.root, '02/acceptance.json'), '{}')
  await writeReport(run.root, [attempt, { ...attempt, id: '02', repeat: 2 }, { ...attempt, id: '03', repeat: 3 }])

  const summary = JSON.parse(readFileSync(join(run.root, 'summary.json'), 'utf8'))

  expect(summary.groups[0].successes).toBe(1)
  expect(summary.attempts.map((row: { acceptance: { complete: boolean } }) => row.acceptance.complete)).toEqual([
    false,
    false,
    true,
  ])
})
