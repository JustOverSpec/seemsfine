import { expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runScript } from '../run-script.ts'

test.each([
  ['logtape', 'json', '@logtape/logtape'],
  ['evlog', 'json', 'evlog'],
  ['pino', 'json', 'pino'],
  ['pino', 'pretty', 'pino-pretty'],
])('startup explains how to install the missing %s %s dependency', (library, format, dependency) => {
  const root = join(import.meta.dir, '../..')
  const cwd = mkdtempSync(join(tmpdir(), 'seemsfine-logger-'))

  try {
    // Resolve imports from a temporary copy so the repository's installed logging backends cannot mask
    // a missing optional dependency. Keep pino available when testing the separate pretty printer.
    cpSync(join(root, 'src'), join(cwd, 'src'), { recursive: true })
    cpSync(join(root, 'package.json'), join(cwd, 'package.json'))
    mkdirSync(join(cwd, 'node_modules'))

    for (const name of ['hono', 'zod', ...(dependency === 'pino-pretty' ? ['pino'] : [])]) {
      symlinkSync(join(root, 'node_modules', name), join(cwd, 'node_modules', name), 'dir')
    }

    const script = `
      import assert from 'node:assert/strict'
      import { FineServer } from 'seemsfine'
      import { initializeLogger, log } from 'seemsfine/services'
      const opening = new FineServer().open()
      const failed = await Promise.allSettled([opening, initializeLogger()])
      const [first, second] = failed
      assert.equal(first.status, 'rejected')
      assert.equal(second.status, 'rejected')
      assert.equal(first.reason, second.reason)
      assert.throws(() => log.error, /initializeLogger/)
      assert.ok(first.reason.message.includes('bun add ' + process.argv[1]))
      await assert.rejects(initializeLogger(), (error) => error !== first.reason && error.message === first.reason.message)
    `
    const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', '-e', script, dependency], {
      cwd,
      env: {
        FINE_DEPLOYMENT_MODE: 'MULTI',
        FINE_SERVER_LOG_LIBRARY: library,
        FINE_SERVER_LOG_FORMAT: format,
        FINE_SQLITE_PATH: cwd,
      },
    })

    expect(result.exitCode, result.stderr.toString()).toBe(0)
    expect(result.stdout.toString()).toBe('')
    expect(result.stderr.toString()).toBe('')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('standalone callers share one logger without opening a datastore', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { config, initializeLogger, log } from 'seemsfine/services'
    assert.throws(() => log.info, /initializeLogger/)
    const pending = initializeLogger()
    assert.throws(() => log.info, /initializeLogger/)
    await Promise.all([pending, initializeLogger()])
    assert.ok(Object.isFrozen(config))
    const first = log
    assert.equal(typeof first.info, 'function')
    await initializeLogger()
    assert.equal(first, log)
  `

  runScript(script, { FINE_SQLITE_PATH: import.meta.dir })
})

test('startup reports logging once and no datastore success when the connection fails', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConnectionError, FineServer } from 'seemsfine'
    import { initializeLogger, log, datastore } from 'seemsfine/services'
    const app = new FineServer()
    await Promise.all([initializeLogger(), assert.rejects(app.open(), ConnectionError)])
    await assert.rejects(app.open(), ConnectionError)
    assert.equal(typeof log.info, 'function')
    assert.throws(() => datastore.ping, /open/)
  `
  const result = runScript(script, { FINE_SERVER_SILENT_STARTUP: 'false', FINE_SQLITE_PATH: import.meta.dir })

  expect(result.stdout).toBe('')
  expect(result.stderr.trim()).toEndWith('🛠️  configuration applied\n📝 logging configured')
})

test('a server shares the explicitly initialized process services across openings', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { config, initializeLogger, log } from 'seemsfine/services'
    import { FineLogger, FineServer } from 'seemsfine'
    const app = new FineServer()
    process.env.FINE_SERVER_LISTEN_PORT = '4100'
    await initializeLogger()
    const settings = config
    const original = log
    assert.ok(original instanceof FineLogger)
    assert.equal(settings.serverListenPort, 4100)
    for (const server of [app, new FineServer()]) {
      await server.open()
      assert.equal(settings, server.config)
      assert.equal(original, server.logger)
      await server.close()
      assert.equal(settings, config)
      assert.equal(original, log)
    }
  `
  const result = runScript(script, { FINE_SERVER_LISTEN_PORT: 'invalid', FINE_SQLITE_PATH: ':memory:' })

  expect(result.stderr).toBe('')
  expect(result.stdout).toBe('')
})

test('the datastore binding follows the server lifetime and startup is silent by default', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { FineServer } from 'seemsfine'
    import { datastore } from 'seemsfine/services'
    const app = new FineServer()
    assert.throws(() => datastore.ping, /open/)
    const opening = app.open()
    assert.throws(() => datastore.ping, /open/)
    await opening
    const original = datastore
    assert.equal(original, app.datastore)
    const closing = app.close()
    assert.throws(() => datastore.ping, /open/)
    await closing
    assert.throws(() => datastore.ping, /open/)
    await app.open()
    assert.notEqual(datastore, original)
    await app.close()
  `
  const result = runScript(script, { FINE_SQLITE_PATH: ':memory:' })

  expect(result.stderr).toBe('')
  expect(result.stdout).toBe('')
})

test.each(['SOLO', 'MULTI'])('%s reports shared services once and each successful datastore opening', (mode) => {
  const script = `
    import { FineServer } from 'seemsfine'
    const app = new FineServer()
    await Promise.all([app.open(), app.open()])
    await app.close()
    await app.open()
    await app.close()
  `
  const result = runScript(script, {
    FINE_DEPLOYMENT_MODE: mode,
    FINE_SQLITE_PATH: ':memory:',
    FINE_SERVER_SILENT_STARTUP: 'false',
    FINE_SERVER_LOG_LEVEL: 'silent',
  })

  expect(result.stdout).toBe('')
  expect(result.stderr.trim()).toEndWith(
    '🛠️  configuration applied\n📝 logging configured\n🏢 datastore ready\n🏢 datastore ready',
  )
})
