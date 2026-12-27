import { expect, test } from 'bun:test'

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

test.each(['pino', 'logtape', 'evlog'])('%s protects the process identity from structured fields', (library) => {
  const output = runLogger(
    `logger.info('first')
     logger.info(Object.freeze({ instanceId: 'caller', order: 42 }), 'second')`,
    { FINE_SERVER_LOG_LIBRARY: library },
  )
  const lines = output.split('\n')
  const [first, second] = lines.map((line) => JSON.parse(line))

  expect(second.properties ?? second).toMatchObject({ instanceId: (first.properties ?? first).instanceId, order: 42 })
  expect(lines[1]?.match(/"instanceId":/g)).toHaveLength(1)
})

test('standalone FineLogger instances share the process identity without publishing a service', () => {
  const result = runScript(
    `import assert from 'node:assert/strict'
     import { FineLogger } from 'seemsfine'
     import { logger } from 'seemsfine/services'
     const first = await FineLogger.create()
     const second = await FineLogger.create()
     assert.ok(first instanceof FineLogger)
     assert.throws(() => logger.info, /initializeLogger/)
     const { info } = first
     info('first')
     second.info('second')`,
    { FINE_SQLITE_PATH: import.meta.dir },
  )
  const [first, second] = result.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))

  expect(first.properties.instanceId).toBeString()
  expect(second.properties.instanceId).toBe(first.properties.instanceId)
})

test.each(['pino', 'logtape', 'evlog'])(
  '%s snapshots only trusted request fields and keeps the same identity',
  (library) => {
    const output = runLogger(
      `const request = { requestId: 'r1', method: 'GET', path: '/orders', secret: 'private', instanceId: 'fake' }
     const { info } = logger.forRequest(request)
     request.path = '/changed'
     info({ order: 42, requestId: 'fake', method: 'fake', path: '/fake', instanceId: 'fake' }, 'load')
     logger.info('outside')`,
      { FINE_SERVER_LOG_LIBRARY: library },
    )
    const [entry, outside] = output.split('\n').map((line) => JSON.parse(line))
    const request = entry.properties ?? entry
    const application = outside.properties ?? outside

    expect(request).toMatchObject({
      instanceId: application.instanceId,
      requestId: 'r1',
      method: 'GET',
      path: '/orders',
      order: 42,
    })
    expect(request).not.toHaveProperty('secret')
    expect(application).not.toHaveProperty('requestId')
  },
)

test.each(['pino', 'logtape', 'evlog'])('%s protects metadata when fields have a custom JSON serializer', (library) => {
  const output = runLogger(
    `const request = logger.forRequest({ requestId: 'r1', method: 'POST', path: '/orders' })
     const fields = Object.freeze({
       secret: 'private',
       /** Redact sensitive values while attempting to replace the framework fields. */
       toJSON() { return { order: 42, requestId: 'wrong', instanceId: 'caller', toJSON: () => ({ secret: 'private' }) } },
     })
     request.info(fields, 'load')
     logger.info({ toJSON: 'data', nested: { toJSON: () => ({ count: 3 }) } }, 'outside')`,
    { FINE_SERVER_LOG_LIBRARY: library },
  )
  const [entry, outside] = output.split('\n').map((line) => JSON.parse(line))
  const application = outside.properties ?? outside

  expect(output).not.toContain('private')
  expect(application).toMatchObject({ toJSON: 'data', nested: { count: 3 } })
  expect(entry.properties ?? entry).toMatchObject({
    order: 42,
    requestId: 'r1',
    method: 'POST',
    path: '/orders',
    instanceId: application.instanceId,
  })
})

test('Pino emits the selected severity once even when fields contain a level', () => {
  const output = runLogger("logger.error(Object.freeze({ level: 30, order: 42 }), 'failed')", {
    FINE_SERVER_LOG_LIBRARY: 'pino',
  })

  expect(JSON.parse(output)).toMatchObject({ level: 50, order: 42, msg: 'failed' })
  expect(output.match(/"level":/g)).toHaveLength(1)
})

test('invalid or throwing serializers omit caller fields without losing the event', () => {
  const output = runLogger(
    `const request = logger.forRequest({ requestId: 'r1', method: 'GET', path: '/' })
     for (const toJSON of [() => 'private', () => ['private'], () => null, () => { throw new Error('private') }]) {
       request.info({ secret: 'private', toJSON }, 'load')
     }`,
  )
  const records = output.split('\n').map((line) => JSON.parse(line))

  expect(records).toHaveLength(4)

  for (const record of records) {
    expect(record.message).toBe('load')
    expect(record.properties).toEqual({ requestId: 'r1', method: 'GET', path: '/', instanceId: expect.any(String) })
  }
})
