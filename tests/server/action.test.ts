import { expect, onTestFinished, test } from 'bun:test'
import { z } from 'zod'

import { SqliteDatastore } from '#datastores'
import { Resource } from '#models'
import { Collection, FineServer } from '#server'
import { createOpenApi } from '#web'
import { runScript } from '../run-script.ts'

/** Isolate each request scenario while exercising normal server startup. */
function server() {
  const datastore = new SqliteDatastore(':memory:')
  const app = new FineServer({ datastore })

  onTestFinished(async () => {
    await app.close()
    await datastore.close()
  })

  return app
}

const lookup = {
  name: 'lookup',
  method: 'POST' as const,
  path: '/orders/lookup',
  input: z
    .object({
      code: z.string().min(1),
    })
    .describe('Order lookup'),
  output: z.array(z.string().min(1)),
}

test('a declared action runs in middleware order and only handles its own method', async () => {
  const app = server()

  app.use('*', async (c, next) => {
    c.header('X-Before', 'yes')
    await next()
  })
  app.action({
    ...lookup,
    handler: async (c, input) => [c.req.method, input.code.toUpperCase()],
  })
  app.use('*', async (c) => c.notFound())
  await app.open()
  const response = await app.request(lookup.path, { method: 'POST', body: '{"code":"a"}' })

  expect(response.status).toBe(200)
  expect(response.headers.get('X-Before')).toBe('yes')
  expect(await response.json()).toEqual({ data: ['POST', 'A'] })
  expect((await app.request(lookup.path)).status).toBe(404)
})

test('JSON actions reject malformed bodies and invalid or extra fields before dispatch', async () => {
  const app = server()
  const methods = ['POST', 'PUT', 'PATCH', 'DELETE'] as const
  let calls = 0

  for (const method of methods) {
    app.action({
      ...lookup,
      method,
      name: method,
      handler: () => {
        calls++

        return []
      },
    })
  }
  await app.open()

  for (const method of methods) {
    for (const [body, status] of [
      ['{', 400],
      ['{"code":""}', 422],
      ['{"code":"a","extra":1}', 422],
    ] as const) {
      expect((await app.request(lookup.path, { method, body })).status).toBe(status)
    }
  }
  expect(calls).toBe(0)
})

test('GET validates decoded query strings without converting numbers', async () => {
  const app = server()

  app.action({ ...lookup, method: 'GET', handler: (_, input) => [input.code] })
  await app.open()
  const response = await app.request(`${lookup.path}?code=001%202`)

  expect(await response.json()).toEqual({ data: ['001 2'] })
  expect((await app.request(`${lookup.path}?code=`)).status).toBe(422)
})

test('GET rejects repeated keys even when the first value is valid', async () => {
  const app = server()

  app.action({ ...lookup, method: 'GET', handler: () => [] })
  await app.open()
  expect((await app.request(`${lookup.path}?code=a&code=b`)).status).toBe(422)
})

test('invalid handler output returns a safe server error', async () => {
  const app = server()

  app.action({ ...lookup, handler: () => ['secret', ''] })
  await app.open()
  const response = await app.request(lookup.path, { method: 'POST', body: '{"code":"a"}' })

  expect(response.status).toBe(500)
  expect(await response.json()).toEqual({
    errors: [{ status: 500, title: 'Internal Server Error', detail: 'An unexpected error occurred' }],
  })
})

test('a missing action result cannot produce a successful response without data', async () => {
  const app = server()

  app.action({ ...lookup, output: z.string().optional(), handler: () => undefined })
  await app.open()
  const response = await app.request(lookup.path, { method: 'POST', body: '{"code":"unknown"}' })

  expect(response.status).toBe(500)
})

const action = { ...lookup, handler: () => [] }

test('registration requires a literal action path', () => {
  expect(() => new FineServer().action({ ...action, path: '/orders/:id' })).toThrow('literal')
})

test('registration requires a valid action identifier', () => {
  expect(() => new FineServer().action({ ...action, name: 'bad name' })).toThrow('name')
})

test('duplicate action names cannot identify two paths', () => {
  const app = new FineServer()

  app.action(action)
  expect(() => app.action({ ...action, path: '/another' })).toThrow('already registered')
})

test('an action cannot shadow a route on the same method', () => {
  const app = new FineServer()

  app.action(action)
  expect(() => app.action({ ...action, name: 'another' })).toThrow('already in use')
  app.patch('/orders/:id', (c) => c.text('original'))
  expect(() => app.action({ ...action, name: 'edit', method: 'PATCH' })).toThrow('already in use')
})

test('collection and action conflicts depend on the method in either order', () => {
  const orders = new Collection({ name: 'orders', schema: Resource, deletable: true })

  for (const method of ['GET', 'POST', 'PATCH', 'DELETE'] as const) {
    const declaration = { ...action, method, path: method === 'POST' ? '/orders' : lookup.path }
    const first = new FineServer()
    const last = new FineServer()

    first.action(declaration)
    expect(() => first.register(orders)).toThrow('already in use')
    last.register(orders)
    expect(() => last.action(declaration)).toThrow('already in use')
  }
  const app = new FineServer()

  app.action(action)
  app.register(orders)
  app.action({ ...action, method: 'PUT', name: 'replace', path: '/orders' })
})

test('actions must be registered before opening', async () => {
  const app = server()

  await app.open()
  expect(() => app.action(action)).toThrow(/before.*open/)
})

test('offline and running snapshots expose detached JSON schemas without handlers', async () => {
  const app = server()

  app.action(action)
  app.get('/custom', (c) => c.text('custom'))
  const offline = await app.describe()

  expect(offline.actions).toMatchObject([
    {
      name: 'lookup',
      method: 'POST',
      path: '/orders/lookup',
      input: { description: 'Order lookup', additionalProperties: false, required: ['code'] },
      output: { type: 'array', items: { type: 'string', minLength: 1 } },
    },
  ])
  expect(offline.actions).toEqual(JSON.parse(JSON.stringify(offline.actions)))
  await app.open()
  const live = await app.describe()

  expect(live.actions).toEqual(offline.actions)
  live.actions.length = 0
  expect((await app.describe()).actions).toHaveLength(1)
})

test('Multi reserves both management paths even for offline descriptions', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { z } from 'zod'
    import { FineServer } from 'seemsfine'

    for (const path of ['/tenant', '/tenants']) {
      const app = new FineServer()

      app.action({ name: 'lookup', path, method: 'PUT', input: z.object({}), output: z.string(), handler: () => '' })
      await assert.rejects(app.describe(), /reserved/)
      await assert.rejects(app.open(), /reserved/)
    }
  `,
    { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_OPENAPI_ENABLED: 'false', FINE_SQLITE_PATH: ':memory:' },
  )
})

test('registration rejects unsupported methods from untyped callers', () => {
  // @ts-expect-error Exercise the runtime guard for JavaScript applications.
  expect(() => new FineServer().action({ ...action, method: 'ALL' })).toThrow('method')
})

test('a later Hono route cannot silently overlap a declared action', async () => {
  const app = server()

  app.action(action)
  app.post('/orders/:id', (c) => c.text('custom'))
  await expect(app.describe()).rejects.toThrow('already in use')
  await expect(app.open()).rejects.toThrow('already in use')
})

test('registration requires a Zod object input and a Zod output', () => {
  // @ts-expect-error JavaScript callers may pass non-object schemas.
  expect(() => new FineServer().action({ ...action, input: z.string() })).toThrow('input')
  // @ts-expect-error A missing output must fail before any handler can write.
  expect(() => new FineServer().action({ ...action, output: undefined })).toThrow('output')
})

test('offline and served OpenAPI describe the JSON action and its array envelope', async () => {
  const app = server()

  app.action(action)
  app.post('/custom', (c) => c.text('custom'))
  const document = createOpenApi(await app.describe(), { origin: 'http://localhost' })

  expect(document.paths[lookup.path]).toMatchObject({
    post: {
      operationId: 'lookup',
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/lookup_input' } } },
      },
      responses: {
        200: {
          content: {
            'application/json': {
              schema: {
                required: ['data'],
                properties: { data: { $ref: '#/components/schemas/lookup_output' } },
              },
            },
          },
        },
        400: { description: 'Malformed JSON body' },
        422: { description: 'Invalid body or query' },
        500: { description: 'Unexpected error' },
      },
    },
  })
  expect(document.components.schemas.lookup_input).toMatchObject({ required: ['code'] })
  expect(document.components.schemas.lookup_output).toMatchObject({ type: 'array', items: { type: 'string' } })
  expect(document.paths).not.toHaveProperty('/custom')
  await app.open()
  const response = await app.request('/openapi.json')

  expect(await response.json()).toEqual(JSON.parse(JSON.stringify(document)))
})

test('GET OpenAPI declares required and optional query parameters without a JSON body', async () => {
  const app = new FineServer()

  app.action({
    ...action,
    method: 'GET',
    input: lookup.input.extend({
      region: z.string().optional(),
    }),
  })
  const { paths } = createOpenApi(await app.describe())
  const path = paths[lookup.path]

  expect(path).toMatchObject({
    get: {
      parameters: [
        { name: 'code', in: 'query', required: true, schema: { type: 'string', minLength: 1 } },
        { name: 'region', in: 'query', required: false, schema: { type: 'string' } },
      ],
    },
  })
  expect(path).not.toHaveProperty('get.requestBody')
  expect(path).not.toHaveProperty('get.responses.400')
})

test('OpenAPI retains disjoint operations on the same path', async () => {
  const app = new FineServer()

  app.register(new Collection({ name: 'orders', schema: Resource }))
  app.action({ ...action, path: '/orders', method: 'PUT' })
  app.action({ ...action, name: 'clear', path: '/orders', method: 'DELETE' })

  expect(createOpenApi(await app.describe()).paths['/orders']).toMatchObject({
    get: { operationId: 'orders_list' },
    post: { operationId: 'orders_create' },
    put: { operationId: 'lookup' },
    delete: { operationId: 'clear' },
  })
})

test('a declared action name stays unique alongside generated collection operation IDs', async () => {
  const app = new FineServer()

  app.register(new Collection({ name: 'orders', schema: Resource }))
  app.action({ ...action, name: 'orders_list' })
  const { paths } = createOpenApi(await app.describe())

  expect(paths[lookup.path]).toMatchObject({ post: { operationId: 'orders_list' } })
  expect(paths['/orders']).not.toMatchObject({ get: { operationId: 'orders_list' } })
})
