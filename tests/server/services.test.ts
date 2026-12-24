import { expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Start a fresh application so each setting takes effect before the logger is created. */
function runLogger(script: string, env: Record<string, string> = {}) {
  const result = Bun.spawnSync(
    [
      process.execPath,
      '--no-env-file',
      '-e',
      `import { getLogger } from 'seemsfine/services'; const logger = await getLogger(); ${script}`,
    ],
    {
      env: { ...env, FINE_SERVER_SILENT_STARTUP: 'true' },
    },
  )

  expect(result.exitCode, result.stderr.toString()).toBe(0)

  // Evlog sends warnings and higher severities to stderr.
  if (env.FINE_SERVER_LOG_LIBRARY === 'evlog') return (result.stdout.toString() + result.stderr.toString()).trim()
  expect(result.stderr.toString()).toBe('')

  return result.stdout.toString().trim()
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
      import { ConfigurationError, FineServer } from 'seemsfine'
      import { getLogger } from 'seemsfine/services'
      await assert.rejects(new FineServer().open(), ConfigurationError)
      const opening = new FineServer({ resolveDomain: () => undefined }).open()
      const failed = await Promise.allSettled([opening, getLogger()])
      const [first, second] = failed
      assert.equal(first.status, 'rejected')
      assert.equal(second.status, 'rejected')
      assert.equal(first.reason, second.reason)
      assert.ok(first.reason.message.includes('bun add ' + process.argv[1]))
      await assert.rejects(getLogger(), (error) => error !== first.reason && error.message === first.reason.message)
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
    import { getLogger } from 'seemsfine/services'
    const [first, second] = await Promise.all([getLogger(), getLogger()])
    assert.equal(first, second)
    assert.equal(first, await getLogger())
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SQLITE_PATH: import.meta.dir },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
})

test('startup reports only the applied configuration when Multi has no domain resolver', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConfigurationError, FineServer } from 'seemsfine'
    await assert.rejects(new FineServer().open(), ConfigurationError)
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SERVER_SILENT_STARTUP: 'false', FINE_DEPLOYMENT_MODE: 'MULTI' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toBe('')
  expect(result.stderr.toString().trim()).toEndWith('🛠️  configuration applied')
})

test('startup reports logging once and no datastore success when the connection fails', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConnectionError, FineServer } from 'seemsfine'
    import { getLogger } from 'seemsfine/services'
    const app = new FineServer()
    await Promise.all([getLogger(), assert.rejects(app.open(), ConnectionError)])
    await assert.rejects(app.open(), ConnectionError)
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SERVER_SILENT_STARTUP: 'false', FINE_SQLITE_PATH: import.meta.dir },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toBe('')
  expect(result.stderr.toString().trim()).toEndWith('🛠️  configuration applied\n📝 logging configured')
})

test('services share the lazy application config and logger with the original exports', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { FineServer, getLogger as originalLogger } from 'seemsfine'
    import { config } from 'seemsfine/config'
    import { getConfig, getLogger } from 'seemsfine/services'
    const settings = getConfig()
    assert.equal(settings, config)
    assert.equal(settings, new FineServer().config)
    assert.ok(Object.isFrozen(settings))
    process.env.FINE_SERVER_LISTEN_PORT = '4100'
    assert.equal(settings.serverListenPort, 4100)
    assert.equal(await getLogger(), await originalLogger())
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SERVER_LISTEN_PORT: 'invalid' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stderr.toString()).toBe('')
  expect(result.stdout.toString()).toBe('')
})

test('getDatastore follows the server lifetime and startup is silent by default', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { FineServer } from 'seemsfine'
    import { getDatastore } from 'seemsfine/services'
    const app = new FineServer()
    assert.throws(() => getDatastore(), /open/)
    const opening = app.open()
    assert.throws(() => getDatastore(), /open/)
    await opening
    const original = getDatastore()
    assert.equal(original, app.datastore)
    const closing = app.close()
    assert.throws(() => getDatastore(), /open/)
    await closing
    assert.throws(() => getDatastore(), /open/)
    await app.open()
    assert.notEqual(getDatastore(), original)
    await app.close()
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SQLITE_PATH: ':memory:' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stderr.toString()).toBe('')
  expect(result.stdout.toString()).toBe('')
})

test('verbose startup reports shared services once and each successful datastore opening', () => {
  const script = `
    import { FineServer } from 'seemsfine'
    const app = new FineServer()
    await Promise.all([app.open(), app.open()])
    await app.close()
    await app.open()
    await app.close()
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_SILENT_STARTUP: 'false', FINE_SERVER_LOG_LEVEL: 'silent' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toBe('')
  expect(result.stderr.toString().trim()).toEndWith(
    '🛠️  configuration applied\n📝 logging configured\n🏢 datastore ready\n🏢 datastore ready',
  )
})
