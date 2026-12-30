import { expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Isolate each export from local settings and detect any database files it creates.
function run(command: 'describe' | 'openapi', mode: string, ...args: string[]) {
  const directory = mkdtempSync(join(tmpdir(), 'seemsfine-discovery-'))

  try {
    const result = Bun.spawnSync([process.execPath, '--no-env-file', `scripts/application/${command}.ts`, ...args], {
      env: {
        FINE_DEPLOYMENT_MODE: mode,
        FINE_SQLITE_PATH: join(directory, 'app.sqlite'),
        FINE_OPENAPI_ENABLED: 'false',
        FINE_MCP_ENABLED: 'false',
      },
      timeout: 5000,
    })

    expect(readdirSync(directory)).toEqual([])

    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
  } finally {
    rmSync(directory, { recursive: true })
  }
}

test('describe prints the Solo application without opening SQLite', () => {
  const result = run('describe', 'SOLO')

  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  expect(result.stdout).toStartWith('{\n  "')
  expect(JSON.parse(result.stdout)).toMatchObject({
    deploymentMode: 'SOLO',
    collections: [{ path: '/stylists' }, { path: '/services' }, { path: '/bookings' }],
    actions: [{ path: '/availability' }],
  })
})

test('openapi prints Multi routes offline with OpenAPI and MCP serving disabled', () => {
  const result = run('openapi', 'MULTI')

  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  expect(result.stdout).toStartWith('{\n  "')
  expect(JSON.parse(result.stdout).paths).toMatchObject({
    '/stylists': { get: expect.any(Object) },
    '/tenants': { post: expect.any(Object) },
  })
})

for (const command of ['describe', 'openapi'] as const) {
  test(`${command} rejects unexpected arguments without printing JSON`, () => {
    const result = run(command, 'SOLO', 'extra')

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe(`Usage: bun run ${command}\n`)
  })

  test(`${command} reports invalid configuration without a stack trace`, () => {
    const result = run(command, 'invalid')

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('Invalid configuration: FINE_DEPLOYMENT_MODE\n')
  })
}
