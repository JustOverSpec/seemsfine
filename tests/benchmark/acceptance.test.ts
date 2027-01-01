import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { promptFor, scenarios } from '../../benchmark/spanner/scenarios.ts'

test('all three Spanner prompts share the product and evaluation contract without coaching skill selection', () => {
  const [baseline, backend, both] = scenarios.map(promptFor) as [string, string, string]
  const [brief] = baseline.split('\n\nUse Bun, TypeScript')

  expect(brief).toContain('£495.75')
  expect(brief).toContain('SPANNER_DB')
  expect(baseline).not.toMatch(/seemsfine|smidge/i)
  expect(backend).toContain('SeemsFine')
  expect(backend).not.toMatch(/smidge/i)
  expect(both).toContain('SeemsFine')
  expect(both).toContain('Smidge')

  for (const prompt of [baseline, backend, both]) {
    expect(prompt.startsWith(`${brief}\n\nUse Bun, TypeScript`)).toBeTrue()
    expect(prompt).not.toMatch(/\bskills?\b/i)
  }
})

/** Run the evaluator from an isolated generated app as the benchmark would. */
async function evaluate(app: string, port = 3000) {
  const output = join(app, 'output')
  const entry = resolve(import.meta.dir, '../../benchmark/spanner/acceptance.ts')
  const child = Bun.spawn(['bun', entry, output], {
    cwd: app,
    stderr: 'ignore',
    env: { ...process.env, SPANNER_PORT: String(port) },
  })
  const status = await child.exited

  return { status, result: await Bun.file(join(output, 'acceptance.json')).json() }
}

test('a broken seed fails evaluation with evidence and never starts the server', async () => {
  const app = mkdtempSync(join(tmpdir(), 'spanner-seed-'))

  try {
    writeFileSync(join(app, 'package.json'), JSON.stringify({ scripts: { seed: 'exit 7', start: 'touch started' } }))

    const { status, result } = await evaluate(app)

    expect(status).not.toBe(0)
    expect(result.complete).toBeFalse()
    expect(result.checks).toMatchObject([{ name: 'Seed database', passed: false }])
    expect(result.checks[0].detail).toContain('7')
    expect(await Bun.file(join(app, 'started')).exists()).toBeFalse()
  } finally {
    rmSync(app, { recursive: true, force: true })
  }
})

test.if(process.env.SPANNER_BROWSER_TEST === '1')(
  'assess a running app without trusting its totals or its tests',
  async () => {
    const app = mkdtempSync(join(tmpdir(), 'spanner-browser-'))

    try {
      const fixture = join(import.meta.dir, 'acceptance.fixture.ts')

      writeFileSync(join(app, 'package.json'), JSON.stringify({ scripts: { seed: 'true', start: `bun "${fixture}"` } }))
      const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
      const port = probe.port

      await probe.stop()
      const { status, result } = await evaluate(app, port)

      expect(status).toBe(0)
      expect(result.complete).toBeTrue()
      expect(result.checks.filter((check: { passed: boolean }) => !check.passed)).toHaveLength(2)
      expect(result.checks).toContainEqual(expect.objectContaining({ name: 'mobile dashboard', passed: false }))
      expect(result.checks).toContainEqual({ name: 'Changes survived a restart', passed: true })
      expect(result.checks).toContainEqual({ name: 'Create a vehicle', passed: true })

      for (const name of ['Tomorrow', 'In 29 days', 'One mile', 'In 499 miles', 'Competing targets']) {
        expect(result.checks).toContainEqual({ name, passed: true })
      }
      expect(result.checks).toContainEqual(expect.objectContaining({ name: 'Seeded dashboard', passed: false }))
      expect(result.consoleErrors).toContain('fixture error')
      expect(Object.keys(result.screenshots)).toHaveLength(12)
      expect(result.videos).toEqual(['videos/mobile.webm', 'videos/desktop.webm'])

      for (const path of [...Object.values(result.screenshots), ...result.videos]) {
        expect(Bun.file(join(app, 'output', String(path))).size).toBeGreaterThan(0)
      }
    } finally {
      rmSync(app, { recursive: true, force: true })
    }
  },
  60000,
)
