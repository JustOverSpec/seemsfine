import { expect, onTestFinished, test } from 'bun:test'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { methodOverride } from 'hono/method-override'
import { z } from 'zod'

import type { RegistrationOptions, RequestContext } from '#server'
import { Controller } from '#controllers'
import { SqliteDatastore } from '#datastores'
import { Resource } from '#models'
import { Collection, FineServer } from '#server'
import { runScript } from '../../run-script.ts'

const lookup = {
  name: 'lookup',
  method: 'GET' as const,
  path: '/lookup',
  input: z.object({ code: z.string() }).describe('Look up a code'),
  output: z.string(),
  /** Return the decoded value to expose any query encoding mistakes. */
  handler: (_c: unknown, input: { code: string }) => input.code,
}

/** Give each server a private store so opening and closing it cannot affect other tests. */
function server() {
  const datastore = new SqliteDatastore(':memory:')
  const app = new FineServer({ datastore })

  onTestFinished(async () => {
    await app.close()
    await datastore.close()
  })

  return app
}

/** Send a modern MCP request with its required protocol envelope and HTTP headers. */
function request(
  app: Pick<FineServer, 'request'>,
  origin?: string,
  name?: string,
  args?: Record<string, unknown>,
  headers?: Record<string, string>,
) {
  const method = name ? 'tools/call' : 'tools/list'
  const version = '2026-07-28'

  return app.request('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'Mcp-Protocol-Version': version,
      'Mcp-Method': method,
      Authorization: 'Bearer test',
      ...headers,
      ...(name && { 'Mcp-Name': name }),
      ...(origin !== undefined && { Origin: origin }),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        ...(name && { name, arguments: args }),
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    }),
  })
}

/** Inspect tool results and protocol errors without relying on the implementation's registry. */
async function call(app: FineServer, name: string, args: Record<string, unknown>, headers?: Record<string, string>) {
  const response = await request(app, undefined, name, args, headers)
  const body = (await response.json()) as { result?: unknown; error?: unknown }

  return body.result ?? body.error
}

/** Read the generated UUID from a real write for subsequent requests. */
async function create(app: FineServer, name: string, args: Record<string, unknown>) {
  const result = await call(app, name, args)

  return z.object({ structuredContent: z.object({ data: z.object({ id: z.uuid() }) }) }).parse(result).structuredContent
    .data.id
}

/** Assert discovery succeeds before inspecting the tool declarations. */
async function list(app: FineServer) {
  const response = await request(app)

  expect(response.status).toBe(200)
  const { result } = (await response.json()) as { result: { tools: { name: string }[] } }

  return result.tools
}

test('MCP discovers supported collection operations alongside OpenAPI', async () => {
  const app = server()
  const schema = Resource.extend({ title: z.string().describe('Book title') }).describe('Books')

  app.register(new Collection({ name: 'books', schema }))
  app.register(new Collection({ name: 'drafts', schema, deletable: true }))
  await app.open()
  const tools = await list(app)

  expect(tools.map((tool) => tool.name).sort()).toEqual([
    'books_create',
    'books_get',
    'books_list',
    'books_update',
    'drafts_create',
    'drafts_delete',
    'drafts_get',
    'drafts_list',
    'drafts_update',
  ])
  expect(tools).toContainEqual(
    expect.objectContaining({
      name: 'books_create',
      description: 'Books',
      inputSchema: expect.objectContaining({
        properties: expect.objectContaining({ title: expect.objectContaining({ description: 'Book title' }) }),
      }),
    }),
  )
  expect((await app.request('/openapi.json')).status).toBe(200)
})

test('MCP rejects foreign or opaque origins and permits the request origin', async () => {
  const app = server()

  await app.open()
  expect((await request(app, 'https://localhost')).status).toBe(403)
  expect((await request(app, 'null')).status).toBe(403)
  expect((await request(app, 'http://localhost')).status).toBe(200)
})

test.each(['action', 'collection'])('enabled MCP reserves /mcp against a registered %s', async (kind) => {
  const app = server()

  if (kind === 'collection') app.register(new Collection({ name: 'mcp', schema: Resource }))
  else app.action({ ...lookup, path: '/mcp' })
  await expect(app.open()).rejects.toThrow('/mcp')
})

test('disabling MCP leaves its path available to the application', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { Collection, FineServer } from 'seemsfine'
    import { Resource } from 'seemsfine/models'
    const app = new FineServer()

    app.register(new Collection({ name: 'mcp', schema: Resource }))
    await app.open()
    const response = await app.request('/mcp')
    assert.deepEqual((await response.json()).data, [])
    assert.equal((await app.request('/openapi.json')).status, 200)
    await app.close()
    `,
    { FINE_MCP_ENABLED: 'false', FINE_SQLITE_PATH: ':memory:' },
  )
})

test('discovery applies registration choices without changing HTTP or snapshot metadata', async () => {
  const app = server()

  app.register(new Collection({ name: 'books', schema: Resource }), { mcpOperations: ['get'] })
  app.register(new Collection({ name: 'drafts', schema: Resource }), { mcp: false })
  app.action(lookup)
  app.action({ ...lookup, path: '/private', name: 'private', mcp: false })
  await app.open()

  const tools = await list(app)

  expect(tools.map((tool) => tool.name).sort()).toEqual(['books_get', 'lookup'])
  expect(tools).toContainEqual(
    expect.objectContaining({
      name: 'lookup',
      description: 'Look up a code',
      inputSchema: expect.objectContaining({ required: ['code'] }),
    }),
  )
  expect((await app.request('/private?code=abc')).status).toBe(200)
  expect((await app.request('/drafts')).status).toBe(200)
  expect((await app.describe()).actions[1]).not.toHaveProperty('mcp')
})

test.each([
  { mcpOperations: [] },
  { mcpOperations: ['list', 'list'] },
  { mcpOperations: ['delete'] },
  { mcpOperations: ['patch'] },
  { mcpOperations: 'list' },
  { mcp: false, mcpOperations: ['get'] },
  { mcp: 'true' },
])('opening rejects invalid MCP selections %j', async (options) => {
  const app = server()

  // Check registrations from JavaScript callers too.
  app.register(new Collection({ name: 'books', schema: Resource }), options as RegistrationOptions)
  await expect(app.open()).rejects.toThrow(/MCP/)
})

test.each([{ name: 'books_list' }, { name: 'lookup', mcp: 'false' }])(
  'opening rejects invalid action enrollment %j',
  async (options) => {
    const app = server()

    app.register(new Collection({ name: 'books', schema: Resource }))
    app.action({ ...lookup, ...(options as { name: string; mcp?: boolean }) })
    await expect(app.open()).rejects.toThrow(/MCP/)
  },
)

test('tool calls invoke only enrolled actions through their HTTP method and middleware', async () => {
  const app = server()

  app.use('/lookup', async (c, next) => {
    if (c.req.header('Authorization') !== 'Bearer test') return c.body(null, 403)
    await next()
  })
  app.action(lookup)
  app.action({ ...lookup, method: 'POST', name: 'create', path: '/create' })
  app.action({ ...lookup, name: 'private', path: '/private', mcp: false })
  app.register(new Collection({ name: 'drafts', schema: Resource }), { mcpOperations: ['get'] })
  await app.open()

  const input = { code: 'a & b' }

  for (const name of ['lookup', 'create']) {
    expect(await call(app, name, input)).toMatchObject({ structuredContent: { data: input.code } })
    expect(await call(app, name, { ...input, unexpected: 'bad' })).toMatchObject({
      isError: true,
      structuredContent: { errors: [{ status: 422 }] },
    })
  }

  for (const name of ['private', 'drafts_create', 'tenants_list']) {
    expect(await call(app, name, {})).toMatchObject({ code: -32602 })
  }
  expect(await (await app.request('/drafts')).json()).toMatchObject({ data: [] })
})

test.each(['X-HTTP-Method-Override', 'X-Override'])(
  '%s cannot turn an enrolled update into an unenrolled delete',
  async (header) => {
    const app = server()
    const books = new Collection({ name: 'books', schema: Resource, deletable: true })

    app.use(methodOverride({ app, header }))
    app.use('/books/:id', async (c, next) => {
      if (
        c.req.method === 'PATCH' &&
        (c.req.header('Authorization') !== 'Bearer test' || c.req.header('Cookie') !== 'session=abc')
      ) {
        return c.body(null, 403)
      }
      await next()
    })
    app.register(books, { mcpOperations: ['create', 'update'] })
    await app.open()
    const id = await create(app, 'books_create', {})
    const result = await call(
      app,
      'books_update',
      { id, enabled: false },
      { [header]: 'DELETE', Cookie: 'session=abc' },
    )
    const record = await app.request(`/books/${id}`)

    expect(record.status).toBe(200)
    expect(await record.json()).toMatchObject({ data: { id, enabled: false } })
    expect(result).toMatchObject({ isError: false })
  },
)

test('compression negotiated by the MCP client leaves the internal action result readable', async () => {
  const app = server()

  app.use(compress({ threshold: 0 }))
  app.action(lookup)
  await app.open()
  const result = await call(app, 'lookup', { code: 'book' }, { 'Accept-Encoding': 'gzip' })

  expect(result).toMatchObject({ structuredContent: { data: 'book' }, isError: false })
})

test('buffering a write in body limit middleware preserves the completed tool result', async () => {
  const app = server()

  app.use(bodyLimit({ maxSize: 1024 }))
  app.register(new Collection({ name: 'books', schema: Resource }))
  await app.open()
  const result = await call(app, 'books_create', {})
  const records = await app.request('/books')

  expect(await records.json()).toMatchObject({ data: [{ enabled: true }] })
  expect(result).toMatchObject({ isError: false, structuredContent: { data: { enabled: true } } })
})

test('legacy initialization and calls return readable SSE results', async () => {
  const app = server()

  app.action(lookup)
  await app.open()

  /** Legacy clients negotiate SSE and receive JSON-RPC results in data lines. */
  async function send(method: string, params: object) {
    const response = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })

    expect(response.status).toBe(200)
    const data = (await response.text()).split('\n').find((line) => line.startsWith('data:'))

    return JSON.parse(data?.slice(5) ?? '').result
  }

  const hello = await send('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  })

  expect(hello.capabilities.tools).toBeDefined()
  const result = await send('tools/call', { name: 'lookup', arguments: { code: 'a' } })

  expect(result.structuredContent).toEqual({ data: 'a' })
  expect(JSON.parse(result.content[0].text)).toEqual({ data: 'a' })
})

test('collection creation uses the registered controller and preserves validation and visibility', async () => {
  const app = server()
  const schema = Resource.extend({ title: z.string(), secret: z.string() })

  class Books extends Controller<typeof schema> {
    static readonly omit = ['secret']

    /** Mark the response so dispatch to the registered override is observable. */
    override async create(c: RequestContext, input: unknown) {
      const record = await super.create(c, input)

      return { ...record, title: record.title.toUpperCase() }
    }
  }

  app.register(new Collection({ name: 'books', path: '/shop/books', schema, controller: Books }))
  await app.open()
  const result = await call(app, 'books_create', { title: 'book', secret: 'private' })

  expect(result).toMatchObject({ structuredContent: { data: { title: 'BOOK' } }, isError: false })
  expect(JSON.stringify(result)).not.toContain('private')
  expect(await call(app, 'books_create', { title: 'invalid' })).toMatchObject({
    isError: true,
    structuredContent: { errors: [{ status: 422 }] },
  })
  expect(await (await app.request('/shop/books')).json()).toMatchObject({ data: [{ title: 'book' }] })
})

test('nested tools use flat parent and item IDs to create, read, update and delete the same record', async () => {
  const app = server()
  const parent = new Collection({ name: 'shops', schema: Resource })
  const schema = Resource.extend({ title: z.string() })

  app.register(parent)
  app.register(new Collection({ name: 'books', schema, parent, deletable: true }))
  await app.open()
  const tools = await list(app)

  expect(tools).toContainEqual(
    expect.objectContaining({
      name: 'books_update',
      inputSchema: expect.objectContaining({ required: expect.arrayContaining(['shopId', 'id']) }),
    }),
  )
  const shopId = await create(app, 'shops_create', {})
  const id = await create(app, 'books_create', { shopId, title: 'book' })
  const ids = { shopId, id }

  expect(await call(app, 'books_update', { ...ids, title: 'edited' })).toMatchObject({
    structuredContent: { data: { ...ids, title: 'edited' } },
  })
  expect(await call(app, 'books_get', ids)).toMatchObject({ structuredContent: { data: { title: 'edited' } } })
  expect(await call(app, 'books_delete', ids)).toMatchObject({ isError: false, content: [] })
  expect((await app.request(`/shops/${shopId}/books/${id}`)).status).toBe(404)
})

test('list and item reads encode structured selection, filters, sorting and paging through HTTP', async () => {
  const app = server()
  const schema = Resource.extend({ title: z.string(), price: z.number(), password: z.string() })

  app.register(new Collection({ name: 'books', schema }))
  await app.open()
  const id = await create(app, 'books_create', { title: 'a & b', price: 4, password: 'secret' })

  await create(app, 'books_create', { title: 'a & b', price: 5, password: 'secret' })
  await create(app, 'books_create', { title: 'other', price: 6, password: 'secret' })
  const args = {
    fields: ['price'],
    filter: { title: 'a & b', price: { gte: 4, lt: 6 } },
    sort: '-price',
    page: { number: 2, size: 1 },
  }

  expect(await call(app, 'books_list', args)).toMatchObject({
    structuredContent: { data: [{ id, price: 4 }], meta: { pagination: { totalItems: 2 } } },
  })
  const read = await call(app, 'books_get', { id, fields: [] })

  expect(read).toHaveProperty('structuredContent.data', { id })

  for (const bad of [{ fields: ['password'] }, { sort: 'password' }, { filter: { price: { gt: 'bad' } } }]) {
    expect(await call(app, 'books_list', bad)).toMatchObject({
      isError: true,
      structuredContent: { errors: [{ status: 422 }] },
    })
  }
})

test('delete rejects unused arguments and unsafe item IDs before a route can run', async () => {
  const app = server()

  app.register(new Collection({ name: 'items', schema: Resource, deletable: true }))
  await app.open()
  const id = await create(app, 'items_create', {})

  for (const args of [{ id, extra: true }, { id: '../mcp' }, { id: '%2f' }, {}]) {
    expect(await call(app, 'items_delete', args)).toMatchObject({ isError: true })
  }
  expect((await app.request(`/items/${id}`)).status).toBe(200)
})

test('read schemas advertise visible fields, queryable names and page limits', async () => {
  const app = server()
  const schema = Resource.extend({
    title: z.string(),
    price: z.number(),
    password: z.string(),
    tags: z.array(z.string()),
  })

  app.register(new Collection({ name: 'books', schema }))
  await app.open()
  const tools = await list(app)
  const tool = tools.find(({ name }) => name === 'books_list')

  expect(tool).toMatchObject({
    inputSchema: {
      properties: {
        fields: { items: { enum: expect.arrayContaining(['title', 'tags']) } },
        filter: {
          description: expect.stringContaining(
            'eq, ne: id, enabled, title. eq, ne, gt, gte, lt, lte: createdAt, updatedAt, price',
          ),
        },
        sort: { description: expect.stringContaining('title') },
        page: { properties: { number: { exclusiveMinimum: 0 }, size: { maximum: 100 } } },
      },
    },
  })
  expect(JSON.stringify(tool)).not.toContain('password')

  for (const size of [99, 100, 101]) {
    expect(await call(app, 'books_list', { page: { size } })).toMatchObject({ isError: size > 100 })
  }
})

test('only enrolled get targets can be discovered or expanded as relationships', async () => {
  const app = server()
  const people = new Collection({ name: 'people', schema: Resource })
  const shops = new Collection({ name: 'shops', schema: Resource })
  const schema = Resource.extend({ ownerId: z.uuid(), shopId: z.uuid() })

  app.register(new Collection({ name: 'books', schema, references: { ownerId: people, shopId: shops } }))
  app.register(people)
  app.register(shops, { mcpOperations: ['create'] })
  app.action({ ...lookup, name: 'shops_get' })
  await app.open()
  const ownerId = await create(app, 'people_create', {})
  const shopId = await create(app, 'shops_create', {})
  const id = await create(app, 'books_create', { ownerId, shopId })
  const tools = await list(app)

  for (const name of ['books_get', 'books_list']) {
    const args = name === 'books_get' ? { id } : {}

    expect(tools.find((tool) => tool.name === name)).toMatchObject({
      inputSchema: { properties: { include: { items: { enum: ['owner'] } } } },
    })
    const result = await call(app, name, { ...args, fields: [], include: ['owner'] })

    expect(result).toHaveProperty(
      name === 'books_get' ? 'structuredContent.data.owner.id' : 'structuredContent.data.0.owner.id',
      ownerId,
    )

    for (const include of [['shop'], ['owner,shop']]) {
      expect(await call(app, name, { ...args, include })).toMatchObject({ isError: true })
    }
  }
})

test('Multi dispatch rejects ownership changes while reading an MCP request', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { Collection, FineServer } from 'seemsfine'
    import { Resource } from 'seemsfine/models'

    const app = new FineServer()
    const blue = 'https://blue.test.example'
    const deployment = 'https://deployment.test.example'
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
    const message = (method, params = {}) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    const register = async (name) => {
      const response = await app.request(deployment + '/tenants', {
        method: 'POST', body: JSON.stringify({ name, domain: 'blue.test.example' })
      })
      assert.equal(response.status, 201)
    }

    app.register(new Collection({ name: 'books', schema: Resource }))
    await app.open()
    await register('Blue')
    for (const host of [deployment, 'https://docs.test.example', 'https://unknown.test.example']) {
      assert.equal((await app.request(host + '/mcp', { method: 'POST', headers, body: message('tools/list') })).status, 404)
    }
    const list = await app.request(blue + '/mcp', { method: 'POST', headers, body: message('tools/list') })
    const text = await list.text()

    assert.match(text, /books_create/)
    assert.doesNotMatch(text, /tenants_/)

    const body = new ReadableStream({
      async pull(controller) {
        const moved = await app.request(blue + '/tenant', {
          method: 'PATCH', body: JSON.stringify({ domain: 'moved.test.example' })
        })
        assert.equal(moved.status, 200)
        await register('Replacement')
        controller.enqueue(new TextEncoder().encode(message('tools/call', { name: 'books_create', arguments: {} })))
        controller.close()
      }
    }, { highWaterMark: 0 })
    const response = await app.request(blue + '/mcp', { method: 'POST', headers, body })
    const result = await response.text()

    assert.match(result, /"isError":true/)
    assert.match(result, /"status":403/)
    assert.deepEqual((await (await app.request(blue + '/books')).json()).data, [])
    await app.close()
    `,
    { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_DEPLOYMENT_DOMAIN: 'test.example', FINE_SQLITE_PATH: ':memory:' },
  )
})

test('a shadow route cannot run in place of an enrolled endpoint or forge a successful result', async () => {
  const app = server()
  let intercepted = false

  app.get('/raw/*', (c) => {
    intercepted = true

    return c.json({ data: 'raw' })
  })
  app.use('/fake', async (c) => c.json({ data: 'forged' }))
  app.register(new Collection({ name: 'books', path: '/raw/books', schema: Resource }))
  app.action({ ...lookup, path: '/fake' })
  await app.open()

  expect(await call(app, 'books_list', {})).toMatchObject({ isError: true })
  expect(intercepted).toBe(false)
  expect(await call(app, 'lookup', { code: 'ok' })).toMatchObject({ isError: true })
})

test('copied MCP routes cannot bypass the mounting application’s middleware', async () => {
  const app = server()

  app.register(new Collection({ name: 'books', schema: Resource }))
  await app.open()
  const outer = new Hono()

  outer.use('/books', async (c) => c.body(null, 403))
  outer.route('/', app)
  const result = await request(outer, undefined, 'books_create', {})

  expect(result.status).toBe(403)
  expect(await (await app.request('/books')).json()).toMatchObject({ data: [] })
})

test('a delayed call cannot cross a restart and reopened discovery uses the new snapshot', async () => {
  const app = server()

  app.register(new Collection({ name: 'books', schema: Resource }))
  expect((await request(app)).status).toBe(503)
  await app.open()
  const body = new ReadableStream(
    {
      async pull(controller) {
        await app.close()
        expect((await request(app)).status).toBe(503)
        await app.open()
        controller.enqueue(
          new TextEncoder().encode(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'books_create', arguments: {} },
            }),
          ),
        )
        controller.close()
      },
    },
    { highWaterMark: 0 },
  )
  const response = await app.request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body,
  })

  expect(await response.text()).toContain('"isError":true')
  expect(await (await app.request('/books')).json()).toMatchObject({ data: [] })
  expect(await list(app)).toHaveLength(4)
})

test('an empty operator object or unexpected selector cannot silently broaden a read', async () => {
  const app = server()

  app.register(new Collection({ name: 'items', schema: Resource }))
  await app.open()

  for (const args of [{ filter: { enabled: {} } }, { path: '/other' }, { page: { offset: 2 } }]) {
    expect(await call(app, 'items_list', args)).toMatchObject({ isError: true })
  }
})

test('a plain middleware denial stays a tool error without exposing a raw response', async () => {
  const app = server()

  app.use('/lookup', async (c) => c.text('internal policy', 403))
  app.action(lookup)
  await app.open()
  const result = await call(app, 'lookup', { code: 'ok' })

  expect(result).toMatchObject({ isError: true, structuredContent: { errors: [{ status: 403 }] } })
  expect(JSON.stringify(result)).not.toContain('internal policy')
})

test('only declared error fields from middleware reach the tool result', async () => {
  const app = server()
  const errors = [{ status: 403, title: 'Forbidden' }]

  app.use('/lookup', async (c) => c.json({ errors, debug: 'internal policy' }, 403))
  app.action(lookup)
  await app.open()
  const result = await call(app, 'lookup', { code: 'ok' })

  expect(result).toMatchObject({ isError: true, structuredContent: { errors } })
  expect(JSON.stringify(result)).not.toContain('internal policy')
})
