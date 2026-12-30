import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { parseEnv } from 'node:util'

let directory: string
let target: string

beforeEach(() => {
  directory = mkdtempSync(resolve(tmpdir(), 'seemsfine new app-'))
  target = relative(process.cwd(), join(directory, 'salon'))
})

afterEach(() => {
  rmSync(directory, { recursive: true })
})

// Run the published command so tests also exercise Bun's argument forwarding.
function scaffold(...args: string[]) {
  return Bun.spawnSync([process.execPath, 'run', 'new', ...args])
}

// Compare the shipped scripts with their framework sources so generated apps run the same code.
async function expectScript(path: string, file: string) {
  const source = Bun.file(join(import.meta.dir, '../../scripts/application', file))

  expect(await Bun.file(join(path, 'scripts', file)).bytes()).toEqual(await source.bytes())
}

test('new rejects missing destinations, unknown options and extra arguments before writing', () => {
  for (const args of [[], ['--multi'], [target, '--unknown'], [target, 'extra'], [target, '--multi', '--multi']]) {
    const result = scaffold(...args)

    expect(result.exitCode).toBe(1)
    expect(result.stdout.toString()).toBe('')
    expect(result.stderr.toString()).toContain('bun run new <destination> [--multi]')
  }

  expect(readdirSync(directory)).toEqual([])
})

test('new leaves existing directories and dangling symlinks untouched', () => {
  mkdirSync(target)
  const link = join(directory, 'link')

  symlinkSync('missing', link)

  for (const path of [target, link]) {
    const result = scaffold(path)

    expect(result.exitCode).toBe(1)
    expect(result.stdout.toString()).toBe('')
    expect(result.stderr.toString()).toContain('already exists')
  }

  expect(readdirSync(target)).toEqual([])
  expect(readlinkSync(link)).toBe('missing')
  expect(readdirSync(directory).sort()).toEqual(['link', 'salon'])
})

test('new refuses destinations inside the checkout and its salon example even through a symlink', () => {
  const checkout = join(directory, 'framework')
  const link = join(directory, 'source')

  for (const file of ['package.json', 'scripts/application/new.ts', 'examples/salon']) {
    cpSync(join(import.meta.dir, '../..', file), join(checkout, file), { recursive: true })
  }

  symlinkSync(checkout, link)

  for (const path of ['salon', join(link, 'nested', 'salon'), join(link, 'examples/salon', 'nested', 'salon')]) {
    const result = Bun.spawnSync([process.execPath, 'run', 'new', path], { cwd: checkout })

    expect(result.exitCode).toBe(1)
    expect(result.stdout.toString()).toBe('')
    expect(result.stderr.toString()).toContain('bun run new ../salon')
  }
})

test('new creates only the standalone Solo starter and prints the next commands', async () => {
  const result = scaffold(target)
  const path = join(directory, 'salon')

  expect(result.exitCode).toBe(0)
  expect(JSON.parse(result.stdout.toString())).toEqual({
    path,
    mode: 'solo',
    steps: [`cd "${path}"`, 'bun install', 'bun test', 'bun run dev'],
  })
  expect(Array.from(new Bun.Glob('**/*').scanSync({ cwd: path, dot: true })).sort()).toEqual([
    '.env',
    '.env.example',
    '.env.test',
    '.gitignore',
    'AGENTS.md',
    'README.md',
    'biome.json',
    'package.json',
    'scripts/describe.ts',
    'scripts/openapi.ts',
    'src/actions/availability.ts',
    'src/app.ts',
    'src/collections/bookings.ts',
    'src/collections/services.ts',
    'src/collections/stylists.ts',
    'src/controllers/booking.ts',
    'src/models/booking.ts',
    'tests/collections/bookings.test.ts',
    'tests/collections/stylists.test.ts',
    'tests/setup.ts',
    'tsconfig.json',
  ])
  const manifest = await Bun.file(join(path, 'package.json')).json()
  const env = await Bun.file(join(path, '.env')).text()

  await expectScript(path, 'describe.ts')
  await expectScript(path, 'openapi.ts')
  expect(manifest.name).toBe('salon')
  expect(manifest.scripts).toMatchObject({
    describe: 'bun scripts/describe.ts',
    openapi: 'bun scripts/openapi.ts',
  })
  expect(manifest.scripts).not.toHaveProperty('tenant:create')
  expect(manifest.scripts).not.toHaveProperty('tenant:list')
  expect(manifest.imports['#app']).toBe('./src/app.ts')
  expect(parseEnv(env)).toMatchObject({
    FINE_SERVER_LISTEN_IP: '127.0.0.1',
    FINE_DEPLOYMENT_MODE: 'SOLO',
  })
  expect(env).toBe(await Bun.file(join(path, '.env.example')).text())
  expect(await Bun.file(join(path, 'README.md')).text()).toContain('Solo')
})

test('new --multi selects Multi settings and instructions for a nested destination', async () => {
  const path = join(directory, 'apps', 'studio')
  const result = scaffold(path, '--multi')

  expect(result.exitCode).toBe(0)
  expect(JSON.parse(result.stdout.toString())).toEqual({
    path,
    mode: 'multi',
    steps: [
      `cd "${path}"`,
      'bun install',
      'bun test',
      'bun run tenant:create "Blue" blue.seemsfine.localhost',
      'bun run dev',
    ],
  })
  const manifest = await Bun.file(join(path, 'package.json')).json()

  expect(manifest.name).toBe('studio')
  expect(manifest.scripts).toMatchObject({
    describe: 'bun scripts/describe.ts',
    openapi: 'bun scripts/openapi.ts',
    'tenant:create': 'bun scripts/tenant.ts create',
    'tenant:list': 'bun scripts/tenant.ts list',
  })
  expect(readdirSync(join(path, 'scripts')).sort()).toEqual(['describe.ts', 'openapi.ts', 'tenant.ts'])
  await expectScript(path, 'describe.ts')
  await expectScript(path, 'openapi.ts')
  await expectScript(path, 'tenant.ts')
  expect(await Bun.file(join(path, 'README.md')).text()).toContain('Multi')
  const env = await Bun.file(join(path, '.env')).text()

  expect(parseEnv(env)).toMatchObject({
    FINE_SERVER_LISTEN_IP: '127.0.0.1',
    FINE_DEPLOYMENT_MODE: 'MULTI',
  })
  expect(env).toBe(await Bun.file(join(path, '.env.example')).text())
})

test('tenant:list prints one JSON document when the app initializes configuration during import', () => {
  const generated = scaffold(target, '--multi')

  expect(generated.exitCode, generated.stderr.toString()).toBe(0)
  mkdirSync(join(target, 'node_modules'))
  symlinkSync(join(import.meta.dir, '../..'), join(target, 'node_modules/seemsfine'), 'dir')
  symlinkSync(join(import.meta.dir, '../../node_modules/zod'), join(target, 'node_modules/zod'), 'dir')
  appendFileSync(
    join(target, 'src/app.ts'),
    "\nimport { initializeConfig } from 'seemsfine/services'\ninitializeConfig()\n",
  )

  const result = Bun.spawnSync([process.execPath, 'run', 'tenant:list'], {
    cwd: target,
    env: { PATH: process.env.PATH, FINE_SQLITE_PATH: ':memory:' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(JSON.parse(result.stdout.toString())).toMatchObject({ data: [] })
})

test('new removes newly created parents if the filesystem rejects the destination name', () => {
  const result = scaffold(join(directory, 'apps', 'x'.repeat(256)))

  expect(result.exitCode).toBe(1)
  expect(result.stdout.toString()).toBe('')
  expect(readdirSync(directory)).toEqual([])
})
