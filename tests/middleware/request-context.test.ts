import { expect, test } from 'bun:test'
import { Hono } from 'hono'

import { FineLogger } from '#logging'
import { requestContext } from '#middleware'
import { initializeLogger, logger } from '#services'

await initializeLogger()

const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/

test('standalone Hono resolves client IDs before handlers and returns the same ID', async () => {
  const app = new Hono().use(requestContext(logger)).get('/', (c) => c.text(c.get('requestId')))

  for (const id of ['client_id-1=', 'a'.repeat(254), 'a'.repeat(255), '', 'bad id', 'a'.repeat(256)]) {
    const response = await app.request('/', { headers: { 'x-request-id': id } })
    const resolved = await response.text()

    if (id === '' || id === 'bad id' || id.length === 256) expect(resolved).toMatch(uuid)
    else expect(resolved).toBe(id)
    expect(response.headers.get('x-request-id')).toBe(resolved)
  }
})

test.each([
  ['raw', () => new Response('ok')],
  ['redirect', () => Response.redirect('https://example.org/other')],
  ['conflicting', () => new Response('ok', { headers: { 'x-request-id': 'upstream-id' } })],
] as const)('%s responses return the resolved request ID', async (_, respond) => {
  const app = new Hono().use(requestContext(logger)).get('/', respond)
  const response = await app.request('/', { headers: { 'x-request-id': 'client-id' } })

  expect(response.headers.get('x-request-id')).toBe('client-id')
})

test('elapsed milliseconds include work awaited by downstream middleware', async () => {
  const app = new Hono()
    .use(requestContext(logger))
    .use(async (c, next) => {
      const before = c.get('elapsedMs')()

      await Bun.sleep(5)
      await next()
      c.header('before', String(before))
    })
    .get('/', (c) => c.json(c.var.elapsedMs()))

  const response = await app.request('/')
  const before = Number(response.headers.get('before'))

  expect(before).toBeGreaterThanOrEqual(0)
  expect(await response.json()).toBeGreaterThan(before)
})

test('overlapping requests bind only their own metadata to both logging signatures', async () => {
  const events: unknown[] = []
  const ready = Promise.withResolvers<void>()
  const app = new Hono()
    .use(
      requestContext({
        ...logger,
        /** Capture the fields supplied to the application logger. */
        info(fields, message?: string) {
          events.push({ fields, message })
        },
      }),
    )
    .post('/:id', async (c) => {
      const { info } = c.var.logger

      if (c.req.path === '/first') {
        await ready.promise
        info({ order: 1, requestId: 'wrong', path: 'wrong', method: 'wrong' }, 'first')
      } else {
        info('second')
        ready.resolve()
      }

      return c.body(null, 204)
    })

  await Promise.all(
    ['first', 'second'].map((id) =>
      app.request(`/${id}?private=value`, {
        method: 'POST',
        headers: { 'x-request-id': id, authorization: 'secret', cookie: 'hidden' },
        body: 'sensitive',
      }),
    ),
  )
  expect(events).toEqual([
    { fields: { method: 'POST', path: '/second', requestId: 'second' }, message: 'second' },
    { fields: { method: 'POST', path: '/first', requestId: 'first', order: 1 }, message: 'first' },
  ])
})

test('request middleware supplies FineLogger instances for framework loggers', async () => {
  const app = new Hono().use(requestContext(logger)).get('/', (c) => c.json(c.var.logger instanceof FineLogger))
  const response = await app.request('/')

  expect(await response.json()).toBe(true)
})

test('a supplied logger cannot mutate the request fields of later messages', async () => {
  const ids: unknown[] = []
  const app = new Hono()
    .use(
      requestContext({
        ...logger,
        /** Simulate a logger that enriches the supplied fields in place. */
        info(fields) {
          if (typeof fields === 'string') throw new Error('Missing request fields')
          ids.push(fields.requestId)
          fields.requestId = 'changed'
        },
      }),
    )
    .get('/', (c) => {
      c.var.logger.info('first')
      c.var.logger.info('second')

      return c.body(null, 204)
    })

  await app.request('/', { headers: { 'x-request-id': 'original' } })
  expect(ids).toEqual(['original', 'original'])
})
