import { expect, test } from 'bun:test'
import { z } from 'zod'

import type { ApplicationDescription, CollectionDescription } from 'seemsfine'
import type { ResourceModel } from 'seemsfine/models'
import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { Resource } from 'seemsfine/models'
import { createOpenApi, ResourceResponse } from 'seemsfine/web'

const orders: CollectionDescription = {
  name: 'orders',
  path: '/sales',
  deletable: true,
  create: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] },
  update: { type: 'object', properties: { price: { type: 'number' } } },
  output: {
    type: 'object',
    properties: { id: { type: 'string' }, price: { type: 'number' } },
    required: ['id', 'price'],
  },
  queryFields: { id: 'string', price: 'number' },
  relationships: [],
  uniqueConstraints: [],
}

const solo: ApplicationDescription = {
  deploymentMode: 'SOLO',
  deploymentDomain: 'example.com',
  actions: [],
  collections: [orders],
}

test('the public generator can describe an empty application', () => {
  const document = createOpenApi({ ...solo, collections: [] }, { title: 'Store', version: '2' })

  expect(document.openapi).toBe('3.1.0')
  expect(document.info).toEqual({ title: 'Store', version: '2' })
  expect(document.paths).toEqual({})
  expect(JSON.stringify(document)).not.toContain('orders')
})

test('each collection has five operations with separate write bodies, response envelopes and status codes', () => {
  const document = createOpenApi(solo, { origin: 'https://store.example.com' })

  expect(document.info).toEqual({ title: 'SeemsFine', version: 'unversioned' })
  expect(document.paths).toMatchObject({
    '/sales': {
      servers: [{ url: 'https://store.example.com' }],
      get: {
        operationId: 'orders_list',
        responses: {
          200: {
            content: {
              'application/json': {
                schema: {
                  required: ['data', 'links', 'meta'],
                  properties: {
                    data: { type: 'array' },
                    links: { $ref: '#/components/schemas/links' },
                    meta: { $ref: '#/components/schemas/meta' },
                  },
                },
              },
            },
          },
          422: { content: { 'application/json': { schema: { $ref: '#/components/schemas/errors' } } } },
          503: expect.any(Object),
          default: expect.any(Object),
        },
      },
      post: {
        operationId: 'orders_create',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/orders_create' } } },
        },
        responses: {
          201: {
            content: {
              'application/json': {
                schema: {
                  required: ['data'],
                  properties: {
                    data: { $ref: '#/components/schemas/orders_record' },
                  },
                },
              },
            },
          },
          400: expect.any(Object),
          422: expect.any(Object),
        },
      },
    },
    '/sales/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        operationId: 'orders_read',
        responses: { 200: expect.any(Object), 404: expect.any(Object), 422: expect.any(Object) },
      },
      patch: {
        operationId: 'orders_update',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/orders_update' } } },
        },
        responses: { 200: expect.any(Object), 409: expect.any(Object) },
      },
      delete: { operationId: 'orders_delete', responses: { 204: { description: expect.any(String) } } },
    },
  })
  expect(JSON.stringify(document.paths)).not.toContain('"403"')
  expect(document.paths['/sales/{id}']).not.toHaveProperty('delete.responses.204.content')
  expect(document.components.schemas).toMatchObject({
    orders_create: orders.create,
    orders_update: orders.update,
    orders_record: orders.output,
    errors: { required: ['errors'] },
    links: { required: ['self', 'first', 'last', 'prev', 'next'] },
    meta: { required: ['pagination'] },
  })
})

test('nested paths keep all ancestor parameters and operation IDs stay distinct for similar names', () => {
  const nested = {
    ...orders,
    name: 'order-items',
    path: '/stores/:shopId/sales/:orderId/items',
    uniqueConstraints: ['price'],
  }
  const second = { ...orders, name: 'order_items', path: '/items' }
  const { paths } = createOpenApi({ ...solo, collections: [nested, second] })
  const path = '/stores/{shopId}/sales/{orderId}/items'

  expect(paths[path]).toMatchObject({
    parameters: [
      { name: 'shopId', in: 'path', required: true },
      { name: 'orderId', in: 'path', required: true },
    ],
    get: { responses: { 404: expect.any(Object) } },
    post: { responses: { 404: expect.any(Object), 409: expect.any(Object) } },
  })
  expect(paths[`${path}/{id}`]).toMatchObject({ parameters: [{ name: 'shopId' }, { name: 'orderId' }, { name: 'id' }] })
  const ids = Object.values(paths).flatMap((item) => Object.values(item).flatMap((op) => op.operationId ?? []))

  expect(new Set(ids).size).toBe(10)
  expect(ids.every((id) => /^\w+$/.test(id))).toBe(true)
})

test('Multi describes deployment and tenant hosts independently', () => {
  const tenants = { ...orders, name: 'tenants', path: '/tenants', uniqueConstraints: ['domain'] }
  const multi = { ...solo, deploymentMode: 'MULTI' as const, tenants }
  const { paths } = createOpenApi(multi, { origin: 'http://docs.example.com:4111' })
  const servers = [{ url: 'http://{tenant}.example.com:4111', variables: { tenant: { default: 'tenant1' } } }]

  expect(Object.keys(paths).sort()).toEqual(['/sales', '/sales/{id}', '/tenant', '/tenants'])
  expect(paths['/tenants']).toMatchObject({
    servers: [{ url: 'http://deployment.example.com:4111' }],
    get: expect.any(Object),
    post: { responses: { 409: expect.any(Object) } },
  })
  expect(paths['/tenant']).toMatchObject({
    servers,
    get: expect.any(Object),
    patch: expect.any(Object),
    delete: { responses: { 409: expect.any(Object) } },
  })
  expect(paths['/tenant']).not.toHaveProperty('parameters')
  expect(paths['/tenants']).not.toHaveProperty('post.responses.403')
  expect(paths['/sales']).toHaveProperty('post.responses.403.description', 'Invalid tenant scope')
  expect(paths['/sales']).toMatchObject({ servers, get: { responses: { 404: expect.any(Object) } } })
  expect(createOpenApi(multi).paths['/sales']).toMatchObject({ servers: [{ url: 'https://{tenant}.example.com' }] })
})

test('recursive resources, shared models and built-in errors have resolvable document references', async () => {
  const note = z.object({
    text: z.string(),
    // Defer the recursive reference so the note schema can finish initializing before replies use it.
    get replies() {
      return z.array(note)
    },
  })
  const address = z.object({ city: z.string() }).meta({ id: 'A #/field' })
  const schema = Resource.extend({
    note,
    from: address,
    to: address,
    $ref: z.string(),
    constraints: z.string(),
  }).refine(() => true)
  const app = new FineServer()

  app.register(new Collection({ name: 'sales', schema }))
  const snapshot = await app.describe()
  const before = JSON.stringify(snapshot)
  const document = createOpenApi(snapshot)
  const refs: string[] = []

  JSON.stringify(document, (key, value) => {
    if (key === '$ref' && typeof value === 'string') refs.push(value)

    return value
  })
  expect(refs).toContain('#/components/schemas/sales_record/$defs/A%20%23~1field')

  for (const ref of refs) {
    let target: unknown = document

    // Decode the URI fragment before splitting the pointer. Decode escaped slashes only inside each token
    // so a slash in a definition name cannot turn into another path segment.
    for (const token of decodeURIComponent(ref).slice(2).split('/')) {
      target = Object(target)[token.replaceAll('~1', '/').replaceAll('~0', '~')]
    }
    expect(target, ref).toBeDefined()
  }
  expect(JSON.stringify(document)).not.toContain('"$schema"')
  expect(document.components.schemas.sales_record).toMatchObject({
    properties: { $ref: { type: 'string' }, constraints: { type: 'string' } },
  })
  expect(JSON.stringify(snapshot)).toBe(before)
})

test('lists advertise real pagination bounds, stored filter types and expressible sort terms', () => {
  const collection: CollectionDescription = {
    ...orders,
    queryFields: {
      id: 'string',
      paid: 'boolean',
      price: 'number',
      startsAt: 'datetime',
      '-x': 'number',
      'a,b': 'string',
      'price][gt': 'string',
    },
  }
  const { paths } = createOpenApi({ ...solo, collections: [collection] })
  const list = paths['/sales'] as { get: { parameters: { name: string; schema: object }[] } }
  const parameters = Object.fromEntries(list.get.parameters.map(({ name, schema }) => [name, schema]))

  expect(Object.keys(parameters)).toHaveLength(list.get.parameters.length)
  expect(parameters).toMatchObject({
    'page[number]': { type: 'integer', default: 1, exclusiveMinimum: 0 },
    'page[size]': { type: 'integer', default: 20, maximum: 100 },
    'filter[id]': { type: 'string' },
    'filter[paid][eq]': { type: 'boolean' },
    'filter[paid][ne]': { type: 'boolean' },
    'filter[price][gt]': { type: 'string' },
    'filter[price][gte]': { type: 'number' },
    'filter[startsAt][lt]': { type: 'string', format: 'date-time' },
    'filter[startsAt][lte]': { type: 'string', format: 'date-time' },
    sort: {
      items: {
        enum: [
          'id',
          '-id',
          'paid',
          '-paid',
          'price',
          '-price',
          'startsAt',
          '-startsAt',
          '--x',
          'price][gt',
          '-price][gt',
        ],
      },
    },
  })
  expect(parameters['filter[id][gt]']).toBeUndefined()
  expect(parameters['filter[paid][lte]']).toBeUndefined()
  expect(paths['/sales/{id}']).not.toHaveProperty('get.parameters.0.name', 'page[number]')
})

test('GET results match sparse and expanded records while writes retain the full output shape', async () => {
  const app = new FineServer()
  const agents = new Collection({
    name: 'agents',
    deletable: true,
    schema: Resource.extend({
      name: z.string(),
      password: z.string(),
    }),
  })
  const queue = new Collection({ name: 'queues', schema: Resource })
  const tickets = new Collection({
    name: 'tickets',
    schema: Resource.extend({
      agentId: z.uuid().nullable(),
      queueId: z.uuid().optional(),
      title: z.string(),
    }),
    references: { agentId: { collection: agents, as: 'owner' }, queueId: queue },
  })

  app.register(tickets)
  app.register(agents)
  app.register(queue)
  const document = createOpenApi(await app.describe())
  const { schemas } = document.components

  expect(schemas.tickets_read).toMatchObject({
    required: ['id'],
    properties: { owner: { anyOf: [{ $ref: '#/components/schemas/agents_fields' }, { type: 'null' }] } },
  })
  expect(schemas.tickets_read?.properties?.queue).toMatchObject({
    anyOf: [{ $ref: '#/components/schemas/queues_fields' }, { type: 'null' }],
  })
  expect(schemas.tickets_record?.properties).not.toHaveProperty('owner')
  expect(schemas.tickets_record?.required).toContain('title')
  expect(schemas.agents_fields?.properties).not.toHaveProperty('password')

  for (const path of ['/tickets', '/tickets/{id}']) {
    const item = document.paths[path] as { get: { parameters: { name: string; schema: object }[] } }
    const params = Object.fromEntries(item.get.parameters.map(({ name, schema }) => [name, schema]))

    expect(params).toMatchObject({
      fields: { items: { enum: ['id', 'enabled', 'createdAt', 'updatedAt', 'agentId', 'queueId', 'title'] } },
      include: { items: { enum: ['owner', 'queue'] } },
      'fields[owner]': { items: { enum: ['id', 'enabled', 'createdAt', 'updatedAt', 'name'] } },
    })
    expect(params['fields[queue]']).toBeDefined()
    expect(item).toHaveProperty('get.responses.403.description', 'Invalid inclusion context')
    expect(item).not.toHaveProperty('post.responses.403')
    expect(JSON.stringify(item.get)).toContain('#/components/schemas/tickets_read')
  }
  expect(document.paths['/tickets']).toHaveProperty('post.responses.404')
  expect(document.paths['/agents/{id}']).toHaveProperty('delete.responses.409')
  await app.open()
  try {
    const response = await app.request('/tickets', {
      method: 'POST',
      body: JSON.stringify({ agentId: null, title: 'Desk' }),
    })
    const { data } = ResourceResponse.parse(await response.json())

    expect(response.status).toBe(201)
    const sparse = await app.request(`/tickets/${data.id}?fields=&include=owner&fields[owner]=name`)

    expect(await sparse.json()).toEqual({ data: { id: data.id, owner: null } })
    const expanded = await app.request('/tickets?include=queue')

    expect(expanded.status).toBe(200)
    expect(await expanded.json()).toMatchObject({ data: [{ id: data.id, queue: null }] })
    expect((await app.request('/tickets?include=owner&fields[owner]=password')).status).toBe(422)
  } finally {
    await app.close()
  }
})

test('deleting a parent can conflict with a restricted descendant even when the first link cascades', async () => {
  const app = new FineServer()
  const shops = new Collection({ name: 'shops', deletable: true, schema: Resource })
  const sales = new Collection({
    name: 'sales',
    deletable: true,
    schema: Resource,
    parent: { collection: shops, onDelete: 'cascade' },
  })
  const lines = new Collection({ name: 'lines', deletable: true, schema: Resource, parent: sales })

  for (const collection of [shops, sales, lines]) app.register(collection)
  const { paths } = createOpenApi(await app.describe())

  expect(paths['/shops/{id}']).toHaveProperty('delete.responses.409')
  expect(paths['/shops/{shopId}/sales/{saleId}/lines/{id}']).not.toHaveProperty('delete.responses.409')
})

test('an empty projection accepts only an empty fieldset without advertising empty enums or sort terms', async () => {
  const app = new FineServer()

  class HiddenController extends Controller<ResourceModel> {
    static readonly omit = Object.keys(Resource.shape)
  }

  app.register(new Collection({ name: 'hidden', schema: Resource, controller: HiddenController }))
  const { paths } = createOpenApi(await app.describe())

  expect(paths['/hidden/{id}']).toMatchObject({
    get: { parameters: [{ name: 'fields', allowEmptyValue: true, schema: { type: 'array', maxItems: 0 } }] },
  })
  expect(JSON.stringify(paths['/hidden'])).not.toContain('"enum":[]')
  expect(JSON.stringify(paths['/hidden'])).not.toContain('"name":"sort"')
})

test('literal reference values inside examples and defaults remain application data', () => {
  const sample = { $ref: '#/invoices/100' }
  const output = { ...orders.output, example: sample, properties: { example: { default: sample } } }
  const { components } = createOpenApi({ ...solo, collections: [{ ...orders, output }] })

  expect(components.schemas.orders_record).toMatchObject({
    example: sample,
    properties: { example: { default: sample } },
  })
})

test('only deletable collections advertise DELETE while the other item operations remain available', () => {
  const immutable = { ...orders, deletable: false }
  const { paths } = createOpenApi({ ...solo, collections: [immutable] })

  expect(paths['/sales/{id}']).not.toHaveProperty('delete')
  expect(paths['/sales/{id}']).toMatchObject({ get: expect.any(Object), patch: expect.any(Object) })
})

test('lists explain the enabled restriction without injecting competing defaults into explicit filters', async () => {
  const app = new FineServer()

  app.register(new Collection({ name: 'orders', schema: Resource }))
  const { paths } = createOpenApi(await app.describe())
  const list = paths['/orders'] as { get: { description: string; parameters: { name: string; schema: object }[] } }

  expect(list.get.description).toContain('Only enabled records are listed by default')
  expect(list.get.description).toContain('An explicit enabled filter replaces this default')
  const filters = list.get.parameters.filter((param) => param.name.startsWith('filter[enabled]'))

  expect(filters.map((param) => param.name)).toEqual(['filter[enabled]', 'filter[enabled][eq]', 'filter[enabled][ne]'])

  for (const filter of filters) expect(filter.schema).toEqual({ type: 'boolean' })
})
