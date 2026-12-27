import { expect, onTestFinished, test } from 'bun:test'

import { runScript } from '../run-script.ts'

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
  const result = runScript(script, { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LEVEL: 'silent' })
  const ids = result.stdout.trim().split('\n')

  expect(new Set(ids).size).toBe(3)

  for (const id of ids) expect(id).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/)
})

test.each(['logtape', 'pino', 'evlog'])(
  '%s records explicit application fields and one correlated HTTP event',
  (library) => {
    const script = `
      import app from './examples/03-request-context.ts'
      import { log } from 'seemsfine/services'
      const response = await app.request('/orders/42', { headers: { 'x-request-id': 'example' } })
      log.info('outside')
      console.log(await response.text())
    `
    const result = runScript(script, { FINE_SQLITE_PATH: ':memory:', FINE_SERVER_LOG_LIBRARY: library })

    const lines = result.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const [entry, access, outside, body] = lines

    expect(lines).toHaveLength(4)
    expect(entry.message ?? entry.msg).toBe('Loading order')
    expect(entry.properties ?? entry).toMatchObject({ requestId: 'example', orderId: '42' })
    expect(entry.properties ?? entry).not.toHaveProperty('path')
    expect(access.message ?? access.msg).toBe('HTTP request')
    expect(access.properties ?? access).toMatchObject({
      requestId: 'example',
      path: '/orders/42',
      method: 'GET',
      status: 200,
    })
    expect(outside.properties ?? outside).not.toHaveProperty('requestId')
    expect(body.requestId).toBe('example')
    expect(body.elapsedMs).toBeGreaterThanOrEqual(0)
  },
)
