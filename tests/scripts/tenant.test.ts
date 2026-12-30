import { expect, onTestFinished, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Share one private SQLite file across invocations so a fresh process can verify each write.
function setup(mode = 'MULTI') {
  const directory = mkdtempSync(join(tmpdir(), 'seemsfine-tenant-'))
  const path = join(directory, 'test.sqlite')

  onTestFinished(() => rmSync(directory, { recursive: true }))

  // Isolate deployment settings from the developer's environment and the root test database.
  function run(...args: string[]) {
    const result = Bun.spawnSync([process.execPath, '--no-env-file', 'scripts/application/tenant.ts', ...args], {
      env: { FINE_SQLITE_PATH: path, FINE_DEPLOYMENT_MODE: mode, FINE_DEPLOYMENT_DOMAIN: 'salon.test' },
    })

    return { exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
  }

  return { path, run }
}

test('invalid tenant commands show usage before opening storage', () => {
  const { path, run } = setup()

  for (const args of [
    [],
    ['delete'],
    ['list', 'extra'],
    ['create', 'Blue'],
    ['create', 'Blue', 'blue.salon.test', 'extra'],
  ]) {
    expect(run(...args)).toMatchObject({ exitCode: 1, stdout: '', stderr: expect.stringContaining('Usage') })
  }

  expect(existsSync(path)).toBe(false)
})

test('Solo rejects tenant management before opening storage', () => {
  const { path, run } = setup('SOLO')

  expect(run('list')).toMatchObject({ exitCode: 1, stdout: '', stderr: expect.stringContaining('MULTI') })
  expect(existsSync(path)).toBe(false)
})

test('list prints the complete paginated response as one JSON document', () => {
  const { run } = setup()
  const { exitCode, stdout, stderr } = run('list')

  expect(exitCode, stderr).toBe(0)
  expect(JSON.parse(stdout)).toMatchObject({
    data: [],
    links: { self: expect.stringContaining('/tenants') },
    meta: { pagination: { totalItems: 0 } },
  })
})

test('create reports API errors and list returns only the accepted registration', () => {
  const { run } = setup()
  const created = run('create', 'Blue Salon', 'blue.salon.test')

  expect(created.exitCode, created.stderr).toBe(0)

  const { data } = JSON.parse(created.stdout)

  expect(data).toMatchObject({ name: 'Blue Salon', domain: 'blue.salon.test', id: expect.any(String) })

  for (const [domain, status] of [
    ['blue.salon.test', 409],
    ['Green.salon.test', 422],
  ] as const) {
    const result = run('create', 'Other', domain)

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(JSON.parse(result.stderr)).toMatchObject({ errors: [{ status, title: expect.any(String) }] })
  }

  const listed = run('list')

  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(JSON.parse(listed.stdout).data).toEqual([data])
})

test('invalid configuration reports only the setting and leaves storage untouched', () => {
  const { path, run } = setup('INVALID')

  expect(run('list')).toEqual({ exitCode: 1, stdout: '', stderr: 'Invalid configuration: FINE_DEPLOYMENT_MODE\n' })
  expect(existsSync(path)).toBe(false)
})
