import { expect, onTestFinished, test } from 'bun:test'
import { Hono } from 'hono'

import { requestContext } from '#middleware'
import { FineServer } from '#server'
import { getLogger } from '#services'

test('the Hello World example serves plain text at GET /', async () => {
  const { default: app } = await import('../../examples/01-hello-world.ts')

  onTestFinished(() => app.close())
  const response = await app.request('/')

  expect(response.status).toBe(200)
  expect(await response.text()).toBe('Hello World!')
})

test('FineServer assigns distinct request IDs even when logging is silent', () => {
  const script = `
    import { FineServer } from 'seemsfine'
    const app = new FineServer()
    app.get('/json', c => c.json({ ok: true }))
    app.get('/text', c => c.text('ok'))
    await app.open()
    for (const path of ['/json', '/text', '/missing']) {
      const response = await app.request(path)
      console.log(response.headers.get('x-request-id'))
    }
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LEVEL: 'silent' },
  })
  const ids = result.stdout.toString().trim().split('\n')

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(new Set(ids).size).toBe(3)

  for (const id of ids) expect(id).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/)
})

test('a routed Hono app with request middleware shares the request ID of the outer server', async () => {
  const outer = new FineServer()
  const inner = new Hono().use(requestContext(await getLogger()))

  inner.get('/', (c) => c.text(c.var.requestId))
  outer.route('/child', inner)

  await outer.open()
  onTestFinished(() => outer.close())

  const response = await outer.request('/child')

  expect(response.headers.get('x-request-id')).toBe(await response.text())
})

test.each(['logtape', 'pino', 'evlog'])(
  '%s scopes example logs and leaves the application logger unchanged',
  (library) => {
    const script = `
      import app from './examples/03-request-context.ts'
      const response = await app.request('/orders/42', { headers: { 'x-request-id': 'example' } })
      app.logger.info('outside')
      console.log(await response.text())
    `
    const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
      env: { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LIBRARY: library },
    })

    expect(result.exitCode, result.stderr.toString()).toBe(0)
    const lines = result.stdout
      .toString()
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const [entry, outside, body] = lines

    expect(lines).toHaveLength(3)
    expect(entry.message ?? entry.msg).toBe('Loading order')
    expect(entry.properties ?? entry).toMatchObject({
      requestId: 'example',
      path: '/orders/42',
      method: 'GET',
      orderId: '42',
    })
    expect(outside.properties ?? outside).not.toHaveProperty('requestId')
    expect(body.requestId).toBe('example')
    expect(body.elapsedMs).toBeGreaterThanOrEqual(0)
  },
)
