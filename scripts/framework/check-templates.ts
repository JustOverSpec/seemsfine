import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const framework = resolve(import.meta.dir, '../..')
const env = { ...process.env }

// Let each starter load its own environment, especially its disposable SQLite path.
for (const key of Object.keys(env)) {
  if (key.startsWith('FINE_') || key === 'NODE_ENV' || key === 'BUN_ENV') delete env[key]
}

// Resolve relative temporary paths before switching to each app's working directory.
env.TMPDIR = resolve(tmpdir())
const directory = mkdtempSync(join(env.TMPDIR, 'seemsfine-templates-'))
let step = ''

try {
  for (const mode of ['solo', 'multi']) {
    const app = join(directory, mode)

    // Keep JSON off the console, but preserve diagnostics such as TypeScript errors on stdout.
    function run(command: string, ...options: string[]) {
      const cwd = command === 'new' ? framework : app
      const args = command === 'install' ? ['install'] : ['run', command, ...options]

      step = `${mode}: bun ${args.join(' ')}`
      console.log(step)
      const result = Bun.spawnSync([process.execPath, ...args], { cwd, env })

      if (!result.success) {
        const stdout = command === 'install' || command === 'check' ? result.stdout.toString() : ''
        // Git and registry errors can include credentials in the remote URL.
        const details = [stdout, result.stderr.toString()]
          .join('\n')
          .trim()
          .replace(/(:\/\/)[^\s/]+@/g, '$1[redacted]@')

        throw new Error(details || `Exit code ${result.exitCode}`)
      }

      return result.stdout.toString()
    }

    // Avoid echoing document contents when a command writes malformed JSON.
    function json(command: string, ...args: string[]) {
      const output = run(command, ...args)

      try {
        return JSON.parse(output)
      } catch {
        throw new Error('Expected valid JSON on stdout')
      }
    }

    const starter = json('new', app, ...(mode === 'multi' ? ['--multi'] : []))

    assert(starter?.mode === mode && starter.path === app, 'Expected the generated mode and destination path')
    run('install')
    run('check')

    const description = json('describe')

    assert(description?.deploymentMode === mode.toUpperCase(), `Expected deploymentMode ${mode.toUpperCase()}`)

    for (const path of ['/stylists', '/services', '/bookings']) {
      assert(
        description.collections.some((collection: { path: string }) => collection.path === path),
        `Expected ${path}`,
      )
    }
    assert(
      description.actions.some((action: { path: string }) => action.path === '/availability'),
      'Expected /availability',
    )

    const document = json('openapi')

    assert(document?.openapi === '3.1.0', 'Expected openapi 3.1.0')

    for (const path of ['/stylists', '/services', '/bookings', '/availability']) {
      assert(document.paths?.[path]?.get, `Expected GET ${path} in OpenAPI paths`)
    }

    if (mode === 'multi') {
      const domain = 'blue.seemsfine.localhost'
      const tenant = json('tenant:create', 'Blue', domain)?.data

      assert(tenant?.name === 'Blue' && tenant.domain === domain, 'Expected Blue and its domain in data')
      assert(typeof tenant.id === 'string' && tenant.id, 'Expected a tenant id in data')
      assert(
        isDeepStrictEqual(json('tenant:list')?.data, [tenant]),
        'Expected tenant:list data to contain the created Blue tenant',
      )
    }
  }
} catch (error) {
  console.error(`Failed: ${step} — ${error instanceof Error ? error.message : 'Unknown error'}`)
  process.exitCode = 1
} finally {
  rmSync(directory, { recursive: true })
}
