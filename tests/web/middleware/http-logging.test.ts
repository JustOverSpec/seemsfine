import { expect, test } from 'bun:test'

import { runScript } from '../../run-script.ts'

test('overlapping requests log their own IDs and final status without private request data', () => {
  const script = `
    import { FineServer } from 'seemsfine'
    const app = new FineServer()
    const ready = Promise.withResolvers()
    app.post('/first', async c => {
      await ready.promise
      return c.body(null, 204)
    })
    await app.open()
    const first = app.request('/first?private=value', {
      method: 'POST',
      headers: { 'x-request-id': 'first', authorization: 'secret', cookie: 'hidden' },
      body: 'sensitive',
    })
    await app.request('/missing', { headers: { 'x-request-id': 'second' } })
    ready.resolve()
    await first
    await app.close()
  `
  const { stdout } = runScript(script, { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LIBRARY: 'pino' })
  const events = stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))

  expect(events).toHaveLength(2)
  expect(events[0]).toMatchObject({ requestId: 'second', method: 'GET', path: '/missing', status: 404 })
  expect(events[1]).toMatchObject({ requestId: 'first', method: 'POST', path: '/first', status: 204 })
  expect(stdout).not.toMatch(/private|secret|hidden|sensitive/)

  for (const event of events) {
    expect(event.msg).toBe('HTTP request')
    expect(event.level).toBe(30)
    expect(event.duration).toBeGreaterThanOrEqual(0)
  }
})

test('a mounted application shares the outer access log and request ID', () => {
  const script = `
    import { Hono } from 'hono'
    import { FineServer } from 'seemsfine'
    import { httpLogging, requestContext } from 'seemsfine/middleware'
    const app = new FineServer()
    const child = new Hono().use(requestContext()).use(httpLogging)
    child.get('/', c => c.text(c.var.requestId))
    app.route('/child', child)
    await app.open()
    const response = await app.request('/child')
    console.log(JSON.stringify([response.headers.get('x-request-id'), await response.text()]))
    await app.close()
  `
  const { stdout } = runScript(script, { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LIBRARY: 'pino' })
  const lines = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))

  expect(lines).toHaveLength(2)
  expect(lines[0].path).toBe('/child')
  expect(lines[1]).toEqual([lines[0].requestId, lines[0].requestId])
})

test('standalone middleware never reports a successful response for an unfinished Hono handler', () => {
  const script = `
    import { Hono } from 'hono'
    import { httpLogging, requestContext } from 'seemsfine/middleware'
    import { initializeLogger } from 'seemsfine/services'
    await initializeLogger()
    const app = new Hono().use(requestContext()).use(httpLogging)
    app.get('/unfinished', () => {})
    app.onError((_error, c) => c.body(null, 500))
    const response = await app.request('/unfinished')
    console.log(response.status)
  `
  const { stdout } = runScript(script, {})

  expect(stdout.trim()).toBe('500')
})
