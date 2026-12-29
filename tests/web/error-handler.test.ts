import { expect, onTestFinished, test } from 'bun:test'
import { basicAuth } from 'hono/basic-auth'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import {
  ConfigurationError,
  ConstraintViolationError,
  FineServer,
  InputValidationError,
  PreconditionFailedError,
  QueryError,
  RecordNotFoundError,
  UniqueViolationError,
} from '#server'
import { runScript } from '../run-script.ts'

test('missing routes identify the method and path without the query', async () => {
  const app = new FineServer()

  await app.open()
  onTestFinished(() => app.close())

  const response = await app.request('/missing?private=value', { method: 'PATCH' })

  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({
    errors: [{ status: 404, title: 'Not Found', detail: 'PATCH /missing not found' }],
  })
})

/** Throw from a route so the test sees the error response Hono actually sends to clients. */
async function requestFailure(error: Error) {
  const app = new FineServer()

  app.get('/example', () => {
    throw error
  })

  await app.open()
  onTestFinished(() => app.close())

  return app.request('/example')
}

const invalidOutput = z.string().safeParse(42)

if (invalidOutput.success) throw new Error('Expected schema validation to fail')

test.each([
  new Error('secret', { cause: new Error('private cause') }),
  new SyntaxError('private template'),
  invalidOutput.error,
  new ConfigurationError(500, 'private config', 'secret'),
  new QueryError(500, 'private SQL', { password: 'secret' }),
  new HTTPException(500, { message: 'private message' }),
])('case %# keeps server diagnostics private', async (error) => {
  const response = await requestFailure(error)

  expect(response.status).toBe(500)
  expect(await response.json()).toEqual({
    errors: [{ status: 500, title: 'Internal Server Error', detail: 'An unexpected error occurred' }],
  })
})

test.each([
  [new InputValidationError(400, 'invalid input', { field: 'name' }), 400, 'invalid input', { field: 'name' }],
  [new PreconditionFailedError(), 412, 'precondition failed', undefined],
  [new RecordNotFoundError(), 404, 'record not found', undefined],
  [new UniqueViolationError(), 409, 'uniqueness violation', undefined],
  [new ConstraintViolationError(), 400, 'database constraint violation', undefined],
] as const)('case %# returns the declared client error', async (error, status, title, detail) => {
  const response = await requestFailure(error)

  expect(response.status).toBe(status)
  expect(await response.json()).toEqual({ errors: [{ status, title, ...(detail && { detail }) }] })
})

test('server errors keep their HTTP status but replace private messages', async () => {
  const response = await requestFailure(new QueryError(502, 'private SQL'))

  expect(response.status).toBe(502)
  expect(await response.json()).toEqual({
    errors: [{ status: 502, title: 'Bad Gateway', detail: 'An unexpected error occurred' }],
  })
})

test.each(['diagnostic note', { note: 'diagnostic note' }])('HTTP exceptions keep %p in diagnostics', async (cause) => {
  const res = new Response('original body', {
    headers: { 'www-authenticate': 'Bearer', 'content-length': '13', 'content-type': 'text/plain' },
  })
  const response = await requestFailure(new HTTPException(401, { message: 'Sign in required', cause, res }))

  expect(response.status).toBe(401)
  expect(response.headers.get('www-authenticate')).toBe('Bearer')
  expect(response.headers.get('content-type')).toContain('application/json')
  expect(response.headers.get('content-length')).not.toBe('13')
  expect(await response.json()).toEqual({
    errors: [{ status: 401, title: 'Sign in required', detail: 'The request could not be completed' }],
  })
})

test('an exception built on the request context replaces body headers and keeps one challenge', async () => {
  const app = new FineServer()

  app.get('/protected', (c) => {
    c.header('content-encoding', 'gzip')
    c.header('content-length', '3')
    c.header('etag', 'old')
    const res = c.text('bad', 401, { 'www-authenticate': 'Bearer' })

    throw new HTTPException(401, { res })
  })

  await app.open()
  onTestFinished(() => app.close())

  const response = await app.request('/protected')

  expect(response.status).toBe(401)
  expect(response.headers.has('content-encoding')).toBe(false)
  expect(response.headers.get('content-length')).not.toBe('3')
  expect(response.headers.has('etag')).toBe(false)
  expect(response.headers.get('www-authenticate')).toBe('Bearer')
  expect(response.headers.get('content-type')).toContain('application/json')
})

test('a Basic Auth challenge has a public status title when the exception has no message', async () => {
  const app = new FineServer()

  app.get(
    '/protected',
    basicAuth({
      realm: 'Members',
      // Deny every credential so the route always challenges the caller.
      verifyUser: () => false,
    }),
    (c) => c.text('Members only'),
  )

  await app.open()
  onTestFinished(() => app.close())

  const response = await app.request('/protected')

  expect(response.status).toBe(401)
  expect(response.headers.get('www-authenticate')).toBe('Basic realm="Members"')
  expect(await response.json()).toEqual({
    errors: [{ status: 401, title: 'Unauthorized', detail: 'The request could not be completed' }],
  })
})

test('an HTTP server failure keeps Retry-After and hides the original body', async () => {
  const res = new Response('private', { headers: { 'retry-after': '10', etag: 'old' } })
  const response = await requestFailure(new HTTPException(503, { res, message: 'secret' }))

  expect(response.status).toBe(503)
  expect(response.headers.get('retry-after')).toBe('10')
  expect(response.headers.has('etag')).toBe(false)
  expect(await response.json()).toEqual({
    errors: [{ status: 503, title: 'Service Unavailable', detail: 'An unexpected error occurred' }],
  })
})

// Run the connection failure in a child process so the exit option can terminate it without ending the suite.
test.each(['respond', 'exit'])('a request-time connection failure follows the %s policy', (action) => {
  const script = `
    import { FineServer } from 'seemsfine'
    import { createSqliteDatastore } from 'seemsfine/datastores'
    const app = new FineServer()
    app.get('/db', c => { createSqliteDatastore(process.cwd()); return c.text('opened') })
    app.get('/health', c => c.text('healthy'))
    await app.open()
    const failed = await app.request('/db?private=value', { headers: { 'x-request-id': 'db-request' } })
    const health = await app.request('/health')
    const id = failed.headers.get('x-request-id')
    console.log(JSON.stringify({ id, status: failed.status, body: await failed.json(), health: await health.text() }))
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: {
      FINE_SQLITE_PATH: ':memory:',
      FINE_DATASTORE_CONNECTION_ERROR_ACTION: action,
      FINE_SERVER_LOG_LIBRARY: 'pino',
    },
  })
  const lines = result.stdout
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))

  expect(result.stderr.toString()).toBe('')
  expect(lines[0].elapsedMs).toBeGreaterThanOrEqual(0)
  expect(lines[0]).toMatchObject({
    requestId: 'db-request',
    level: action === 'exit' ? 60 : 50,
    path: '/db',
    method: 'GET',
    status: 503,
    err: { type: 'ConnectionError', stack: expect.stringContaining('caused by: SQLiteError') },
  })

  if (action === 'exit') {
    expect(result.exitCode).toBe(1)
    expect(lines).toHaveLength(1)
  } else {
    expect(result.exitCode).toBe(0)
    expect(lines[1]).toMatchObject({ requestId: 'db-request', msg: 'HTTP request', status: 503 })
    expect(lines[2]).toMatchObject({ path: '/health', msg: 'HTTP request', status: 200 })
    expect(lines[3]).toEqual({
      id: 'db-request',
      status: 503,
      body: {
        errors: [{ status: 503, title: 'Service Unavailable', detail: 'The service is temporarily unavailable' }],
      },
      health: 'healthy',
    })
  }
})

test('client and server errors log diagnostics once without query strings or routine 404s', () => {
  const script = `
    import { FineServer, BadRequestError } from 'seemsfine'
    const app = new FineServer()
    app.post('/bad', () => { throw new BadRequestError() })
    app.get('/broken', () => { throw new Error('private details') })
    await app.open()
    const bad = await app.request('/bad?secret=hidden', { method: 'POST', headers: { 'x-request-id': 'known' } })
    const broken = await app.request('/broken')
    await app.request('/missing')
    console.log(JSON.stringify([bad.headers.get('x-request-id'), broken.headers.get('x-request-id')]))
  `
  const { stdout } = runScript(script, { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LIBRARY: 'pino' })
  const entries = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))

  const [badId, brokenId] = entries.pop()
  const logs = entries.filter((entry) => entry.msg !== 'HTTP request')
  const access = entries.filter((entry) => entry.msg === 'HTTP request')

  expect(access).toHaveLength(3)
  expect(access[0]).toMatchObject({ requestId: badId, status: 400, path: '/bad' })
  expect(access[1]).toMatchObject({ requestId: brokenId, status: 500, path: '/broken' })
  expect(access[2]).toMatchObject({ status: 404, path: '/missing' })

  expect(badId).toBe('known')
  expect(brokenId).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/)
  expect(logs).toHaveLength(2)

  for (const log of logs) expect(log.elapsedMs).toBeGreaterThanOrEqual(0)

  expect(logs[0]).toMatchObject({
    level: 40,
    requestId: badId,
    method: 'POST',
    path: '/bad',
    status: 400,
    err: { type: 'BadRequestError' },
  })
  expect(logs[1]).toMatchObject({
    level: 50,
    requestId: brokenId,
    method: 'GET',
    path: '/broken',
    status: 500,
    err: { message: 'private details' },
  })
})

test('applications can replace both default handlers', async () => {
  const app = new FineServer({ strict: false })

  app.get('/broken', () => {
    throw new Error()
  })
  app.onError((_error, c) => c.text('custom error', 500))
  app.notFound((c) => c.text('custom missing', 404))

  await app.open()
  onTestFinished(() => app.close())

  expect(await (await app.request('/broken/')).text()).toBe('custom error')
  expect(await (await app.request('/missing')).text()).toBe('custom missing')
})

/** Reopen the cached example because importing it again does not restart a server closed by a previous test. */
async function postUser(body: string) {
  const { default: example } = await import('../../examples/02-error-handling.ts')

  await example.open()
  onTestFinished(() => example.close())

  return example.request('/users', { method: 'POST', body })
}

test('the example accepts names with padding and returns them unchanged', async () => {
  const response = await postUser('{"name":"  Ada  "}')

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ name: '  Ada  ' })
})

test('the example rejects blank names', async () => {
  const response = await postUser('{"name":"   "}')

  expect(response.status).toBe(422)
})

test('the example reports malformed JSON without exposing the input', async () => {
  const response = await postUser('secret')

  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({
    errors: [{ status: 400, title: 'bad request', detail: 'Malformed JSON request body' }],
  })
})

test('the example reports each input issue and each unknown key without exposing values', async () => {
  const response = await postUser('{"name":42,"id":"secret","age":10}')

  expect(response.status).toBe(422)
  expect(await response.json()).toEqual({
    errors: [
      { status: 422, title: 'validation error', detail: { path: ['name'], code: 'invalid_type' } },
      { status: 422, title: 'validation error', detail: { path: ['id'], code: 'unrecognized_keys' } },
      { status: 422, title: 'validation error', detail: { path: ['age'], code: 'unrecognized_keys' } },
    ],
  })
})
