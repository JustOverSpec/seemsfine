import { expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runScript } from '../run-script.ts'

/** Start a fresh application so each setting takes effect before the logger is created. */
function runLogger(script: string, env: Record<string, string> = {}) {
  const result = runScript(
    `import { initializeLogger, logger } from 'seemsfine/services'; await initializeLogger(); ${script}`,
    { ...env, FINE_SERVER_SILENT_STARTUP: 'true' },
  )

  // Evlog sends warnings and higher severities to stderr.
  if (env.FINE_SERVER_LOG_LIBRARY === 'evlog') return (result.stdout + result.stderr).trim()
  expect(result.stderr).toBe('')

  return result.stdout.trim()
}

test('Pino emits JSON at info and shares one instance ID across messages', () => {
  const output = runLogger(
    `
    const { info } = logger
    logger.debug('hidden')
    info({ order: 42 }, 'accepted')
    logger.warn('delayed')
  `,
    { FINE_SERVER_LOG_LIBRARY: 'pino' },
  )
  const records = output.split('\n').map((line) => JSON.parse(line))

  expect(records).toHaveLength(2)
  expect(records[0]).toMatchObject({ level: 30, order: 42, msg: 'accepted' })
  expect(records[0].instanceId).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/)
  expect(records[1]).toMatchObject({ level: 40, msg: 'delayed', instanceId: records[0].instanceId })
})

test('evlog emits structured application events with literal messages and a shared instance ID', () => {
  const output = runLogger(
    `const { info } = logger
     info({ order: 42 }, 'accepted {order}')
     logger.warn('delayed')`,
    { FINE_SERVER_LOG_LIBRARY: 'evlog' },
  )
  const records = output.split('\n').map((line) => JSON.parse(line))

  expect(records).toHaveLength(2)
  expect(records[0]).toMatchObject({ level: 'info', order: 42, message: 'accepted {order}' })
  expect(records[0].instanceId).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/)
  expect(records[1]).toMatchObject({ level: 'warn', message: 'delayed', instanceId: records[0].instanceId })
})

test('the default LogTape logger emits JSON at info with literal messages and structured properties', () => {
  const output = runLogger(
    `const { info } = logger
     info({ order: 42 }, 'accepted {order}')
     logger.warn('delayed')
     logger.debug('hidden')`,
  )
  const records = output.split('\n').map((line) => JSON.parse(line))

  expect(records).toHaveLength(2)
  expect(records[0]).toMatchObject({ level: 'INFO', properties: { order: 42 }, message: 'accepted {order}' })
  expect(records[0].properties.instanceId).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/)
  expect(records[1]).toMatchObject({
    level: 'WARN',
    message: 'delayed',
    properties: { instanceId: records[0].properties.instanceId },
  })
})

test.each([
  ['pino', 'trace', [10, 20, 30, 40, 50, 60]],
  ['pino', 'error', [50, 60]],
  ['pino', 'silent', []],
  ['evlog', 'trace', ['trace', 'debug', 'info', 'warn', 'error', 'fatal']],
  ['evlog', 'debug', ['debug', 'info', 'warn', 'error', 'fatal']],
  ['evlog', 'error', ['error', 'fatal']],
  ['evlog', 'silent', []],
  ['logtape', 'trace', ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL']],
  ['logtape', 'warn', ['WARN', 'ERROR', 'FATAL']],
  ['logtape', 'error', ['ERROR', 'FATAL']],
  ['logtape', 'silent', []],
] satisfies [string, string, (string | number)[]][])('%s filters messages at %s', (library, level, expected) => {
  const output = runLogger(
    `logger.trace('trace')
     logger.debug('debug')
     logger.info('info')
     logger.warn('warn')
     logger.error('error')
     logger.fatal('fatal')`,
    { FINE_SERVER_LOG_LIBRARY: library, FINE_SERVER_LOG_LEVEL: level },
  )

  expect(output ? output.split('\n').map((line) => JSON.parse(line).level) : []).toEqual(expected)
})

test.each(['pino', 'evlog', 'logtape'])(
  '%s pretty output includes the level, message, fields and instance ID',
  (library) => {
    const output = runLogger("logger.info({ order: 42 }, 'ready')", {
      FINE_SERVER_LOG_LIBRARY: library,
      FINE_SERVER_LOG_FORMAT: 'pretty',
    })

    expect(output).not.toStartWith('{')
    expect(output).toContain('INFO')
    expect(output).toContain('ready')
    expect(output).toContain('order')
    expect(output).toContain('42')
    expect(output).toContain('instanceId')
  },
)

test.each([
  ['logtape', 'json', '@logtape/logtape'],
  ['evlog', 'json', 'evlog'],
  ['pino', 'json', 'pino'],
  ['pino', 'pretty', 'pino-pretty'],
])('startup explains how to install the missing %s %s dependency', (library, format, dependency) => {
  const root = join(import.meta.dir, '../..')
  const cwd = mkdtempSync(join(tmpdir(), 'seemsfine-logger-'))

  try {
    cpSync(join(root, 'src'), join(cwd, 'src'), { recursive: true })
    cpSync(join(root, 'package.json'), join(cwd, 'package.json'))
    mkdirSync(join(cwd, 'node_modules'))

    for (const name of ['hono', 'zod', ...(dependency === 'pino-pretty' ? ['pino'] : [])]) {
      symlinkSync(join(root, 'node_modules', name), join(cwd, 'node_modules', name), 'dir')
    }

    const script = `
      import assert from 'node:assert/strict'
      import { FineServer } from 'seemsfine'
      import { initializeLogger, logger } from 'seemsfine/services'
      const opening = new FineServer().open()
      const failed = await Promise.allSettled([opening, initializeLogger()])
      const [first, second] = failed
      assert.equal(first.status, 'rejected')
      assert.equal(second.status, 'rejected')
      assert.equal(first.reason, second.reason)
      assert.throws(() => logger.error, /initializeLogger/)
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
    import { config, initializeLogger, logger } from 'seemsfine/services'
    assert.throws(() => logger.info, /initializeLogger/)
    const pending = initializeLogger()
    assert.throws(() => logger.info, /initializeLogger/)
    await Promise.all([pending, initializeLogger()])
    assert.ok(Object.isFrozen(config))
    const first = logger
    assert.equal(typeof first.info, 'function')
    await initializeLogger()
    assert.equal(first, logger)
  `

  runScript(script, { FINE_SQLITE_PATH: import.meta.dir })
})

test('startup reports logging once and no datastore success when the connection fails', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConnectionError, FineServer } from 'seemsfine'
    import { initializeLogger, logger, datastore } from 'seemsfine/services'
    const app = new FineServer()
    await Promise.all([initializeLogger(), assert.rejects(app.open(), ConnectionError)])
    await assert.rejects(app.open(), ConnectionError)
    assert.equal(typeof logger.info, 'function')
    assert.throws(() => datastore.ping, /open/)
  `
  const result = runScript(script, { FINE_SERVER_SILENT_STARTUP: 'false', FINE_SQLITE_PATH: import.meta.dir })

  expect(result.stdout).toBe('')
  expect(result.stderr.trim()).toEndWith('🛠️  configuration applied\n📝 logging configured')
})

test('a server shares the explicitly initialized process services across openings', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { config, initializeLogger, logger } from 'seemsfine/services'
    import { FineServer } from 'seemsfine'
    const app = new FineServer()
    process.env.FINE_SERVER_LISTEN_PORT = '4100'
    await initializeLogger()
    const settings = config
    const log = logger
    assert.equal(settings.serverListenPort, 4100)
    for (const server of [app, new FineServer()]) {
      await server.open()
      assert.equal(settings, server.config)
      assert.equal(log, server.logger)
      await server.close()
      assert.equal(settings, config)
      assert.equal(log, logger)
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
