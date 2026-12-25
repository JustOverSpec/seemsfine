import { expect, onTestFinished, test } from 'bun:test'
import { z } from 'zod'

import type { CollectionAction, RegistrationOptions } from '#server'
import { SqliteDatastore } from '#datastores'
import { JsonApiErrorResponse, JsonApiListResponse, JsonApiResponse } from '#models'
import { Collection, FineServer } from '#server'
import { Order } from '../../examples/06-data-models.ts'

/** Open a fresh orders collection with the supplied HTTP policy. */
async function serve(options?: RegistrationOptions) {
  const datastore = new SqliteDatastore(':memory:')
  const app = new FineServer({ datastore })

  onTestFinished(async () => {
    await app.close()
    await datastore.close()
  })
  app.register(new Collection({ name: 'orders', schema: Order }), options)
  await app.open()

  return app
}

test.each([{}, { authorize: async () => false }, { authorize: () => 'yes' as never }])(
  'every action requires explicit permission before examining the request',
  async (options) => {
    const app = await serve(options)

    for (const [method, path] of [
      ['POST', '/orders'],
      ['GET', '/orders?page[size]=x'],
      ['GET', '/orders?fields=missing'],
      ['GET', '/orders/missing?fields=missing'],
      ['GET', '/orders/missing'],
      ['PATCH', '/orders/missing'],
      ['DELETE', '/orders/missing'],
    ] as const) {
      const response = await app.request(path, { method, body: method === 'GET' ? undefined : '{' })

      expect(response.status).toBe(403)
    }
  },
)

const order = { name: 'First order', reference: '  A123 ', total: 5 }

/** Seed an order through the authorized collection and return its public representation. */
async function createOrder(app: FineServer, input: unknown = order) {
  const response = await app.request('/orders', { method: 'POST', body: JSON.stringify(input) })

  expect(response.status).toBe(201)

  return JsonApiResponse.extend({ data: Order }).parse(await response.json()).data
}

test('each route asks permission for its own action', async () => {
  const actions: CollectionAction[] = []
  const app = await serve({
    authorize: (_, action) => {
      actions.push(action)

      return false
    },
  })

  await app.request('/orders', { method: 'POST' })
  await app.request('/orders')
  await app.request('/orders/123')
  await app.request('/orders/123', { method: 'PATCH' })
  await app.request('/orders/123', { method: 'DELETE' })
  expect(actions).toEqual(['create', 'list', 'read', 'update', 'delete'])
})

test('an authorized POST returns parsed fields and matching managed timestamps', async () => {
  const app = await serve({
    authorize: async (c, action) => action === 'create' && c.req.path === '/orders',
  })
  const data = await createOrder(app)

  expect(data).toMatchObject({ ...order, reference: 'A123', quantity: 1 })
  expect(data.updatedAt).toBe(data.createdAt)
  expect((await app.request(`/orders/${data.id}`)).status).toBe(403)
})

test('GET reads a persisted order by ID and hides missing records', async () => {
  const app = await serve({ authorize: (_, action) => action === 'create' || action === 'read' })
  const created = await createOrder(app)
  const response = await app.request(`/orders/${created.id}`)

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ data: created })
  expect((await app.request('/orders/missing')).status).toBe(404)
})

test('DELETE returns an empty 204 once, then 404', async () => {
  const app = await serve({ authorize: (_, action) => action === 'create' || action === 'delete' || action === 'read' })
  const { id } = await createOrder(app)
  const path = `/orders/${id}`
  const deleted = await app.request(path, { method: 'DELETE' })

  expect(deleted.status).toBe(204)
  expect(await deleted.text()).toBe('')
  expect((await app.request(path, { method: 'DELETE' })).status).toBe(404)
  expect((await app.request(path)).status).toBe(404)
  expect((await createOrder(app)).id).not.toBe(id)
})

test('PATCH validates and persists a partial update', async () => {
  const app = await serve({ authorize: (_, action) => action === 'create' || action === 'update' || action === 'read' })
  const created = await createOrder(app)
  const response = await app.request(`/orders/${created.id}`, { method: 'PATCH', body: '{"quantity":3}' })

  expect(response.status).toBe(200)
  const { data: updated } = JsonApiResponse.extend({ data: Order }).parse(await response.json())

  expect(updated).toEqual({ ...created, quantity: 3, updatedAt: expect.any(String) })
  expect(await (await app.request(`/orders/${created.id}`)).json()).toEqual({ data: updated })
})

test('list links preserve typed filters, descending sort and page size across requests', async () => {
  const app = await serve({ authorize: (_, action) => action === 'create' || action === 'list' })
  const first = await createOrder(app)
  const second = await createOrder(app, { ...order, reference: 'B123', total: 10 })

  await createOrder(app, { ...order, reference: 'C123', total: 20, quantity: 2 })
  const response = await app.request('/orders?filter[quantity]=1&sort=-total&page[size]=1')

  expect(response.status).toBe(200)
  const page = JsonApiListResponse.extend({
    data: z.array(Order),
    links: JsonApiListResponse.shape.links.extend({
      next: z.string(),
      prev: z.null(),
    }),
  }).parse(await response.json())

  expect(page.data).toEqual([second])
  expect(page.meta).toEqual({
    pagination: { page: { number: 1, size: 1 }, totalItems: 2, totalPages: 2, hasNextPage: true, hasPrevPage: false },
  })
  expect(await (await app.request(page.links.next)).json()).toMatchObject({
    data: [first],
    links: { next: null, prev: expect.any(String) },
  })
})

test('numeric comparisons combine both bounds and preserve filtered totals across pages', async () => {
  const app = await serve({ authorize: () => true })

  for (const total of [2, 5, 10, 20]) {
    await createOrder(app, { ...order, total, reference: String(total) })
  }
  const response = await app.request('/orders?filter[total][gte]=5&filter[total][lt]=20&fields=total&page[size]=1')

  expect(response.status).toBe(200)
  const page = JsonApiListResponse.parse(await response.json())

  expect(page.data).toMatchObject([{ total: 5 }])
  expect(page.meta.pagination.totalItems).toBe(2)
  expect(await (await app.request(z.string().parse(page.links.next))).json()).toMatchObject({ data: [{ total: 10 }] })
  const upper = await app.request('/orders?filter[total][gt]=5&filter[total][lte]=20')

  expect(JsonApiListResponse.parse(await upper.json()).data.map((item) => item.total)).toEqual([10, 20])
})

test('equality comparisons exclude missing and null values and reject duplicate equality', async () => {
  const app = await serve({ authorize: () => true })

  await createOrder(app)
  await createOrder(app, { ...order, reference: 'B', description: null })
  await createOrder(app, { ...order, reference: 'C', description: 'red' })
  await createOrder(app, { ...order, reference: 'D', description: 'blue' })

  for (const [op, expected] of [
    ['', 'C'],
    ['[eq]', 'C'],
    ['[ne]', 'D'],
  ] as const) {
    const response = await app.request(`/orders?filter[description]${op}=red&fields=reference`)

    expect(response.status).toBe(200)
    expect(JsonApiListResponse.parse(await response.json()).data.map((item) => item.reference)).toEqual([expected])
  }

  for (const query of ['filter[total]=5&filter[total][eq]=5', 'filter[total][eq]=5&filter[total]=5']) {
    expect((await app.request(`/orders?${query}`)).status).toBe(422)
  }
})

test('datetime comparisons use instants and preserve fractional precision across offsets', async () => {
  const app = new FineServer()
  const schema = Order.extend({
    startsAt: z
      .union([z.iso.datetime({ offset: true, local: true }), z.iso.datetime({ offset: true, precision: -1 })])
      .nullish(),
  })

  onTestFinished(() => app.close())
  app.register(new Collection({ name: 'orders', schema }), { authorize: () => true })
  await app.open()

  for (const [reference, startsAt] of [
    ['before', '2029-12-31T23:59:59.99999999Z'],
    ['midnight', '2030-01-01T15:00:00+15:00'],
    ['local', '2030-01-01T00:00'],
    ['minute', '2030-01-01T02:00+02:00'],
    ['after', '2029-12-31T20:00:00.00000001-04:00'],
    ['later', '2030-01-01T00:00:00.00000002Z'],
    ['missing', null],
  ]) {
    await createOrder(app, { ...order, reference, startsAt })
  }

  for (const [query, references] of [
    [
      'filter[startsAt][gte]=2030-01-01T00:00:00Z&filter[startsAt][lt]=2030-01-01T00:00:00.00000002Z',
      ['midnight', 'local', 'minute', 'after'],
    ],
    ['filter[startsAt][eq]=2030-01-01T00:00Z', ['midnight', 'local', 'minute']],
    ['filter[startsAt][eq]=2030-01-01T00:00:00.000Z', ['midnight', 'local', 'minute']],
    ['filter[startsAt][ne]=2030-01-01T01:00:00%2B01:00', ['before', 'after', 'later']],
  ] as const) {
    const response = await app.request(`/orders?${query}&fields=reference`)

    expect(response.status).toBe(200)
    expect(JsonApiListResponse.parse(await response.json()).data.map((item) => item.reference)).toEqual([...references])
  }

  expect((await app.request('/orders?filter[startsAt][gt]=2030-02-30T00:00:00Z')).status).toBe(422)
})

test('date and wall-clock comparisons support nullable fields and prohibit ordering ordinary strings and booleans', async () => {
  const app = new FineServer()
  const schema = Order.extend({ day: z.iso.date(), starts: z.iso.time().nullish(), open: z.boolean() })

  onTestFinished(() => app.close())
  app.register(new Collection({ name: 'orders', schema }), { authorize: () => true })
  await app.open()
  await createOrder(app, { ...order, reference: 'A', day: '2024-02-28', starts: '12:00', open: false })
  await createOrder(app, { ...order, reference: 'B', day: '2024-02-29', starts: '12:00:00.0001', open: true })
  await createOrder(app, { ...order, reference: 'C', day: '2024-03-01', starts: '12:00:00.0002', open: true })

  for (const [query, references] of [
    ['filter[day][gt]=2024-02-28&filter[starts][lt]=12:00:00.0002', ['B']],
    ['filter[starts]=12:00:00.0&filter[open][ne]=true', ['A']],
    ['filter[day][lte]=2024-02-29&filter[open][eq]=true', ['B']],
  ] as const) {
    const response = await app.request(`/orders?${query}`)

    expect(response.status).toBe(200)
    expect(JsonApiListResponse.parse(await response.json()).data.map((item) => item.reference)).toEqual([...references])
  }

  for (const query of [
    'filter[day][gt]=2023-02-29',
    'filter[starts][gt]=24:00',
    'filter[open][gte]=true',
    'filter[name][lt]=Z',
    'filter[id][gt]=1',
    'filter[open][ne]=1',
    'filter[total][gt]=1e400',
    'filter[total][gte]=5&filter[total][gte]=6',
    'filter[total][like]=5',
    'filter[total][gt][lt]=5',
    'filter[tenantId][ne]=blue',
  ]) {
    expect((await app.request(`/orders?${query}`)).status, query).toBe(422)
  }
})

test('page links preserve repeated application parameters and lead back from pages past the end', async () => {
  const app = await serve({ authorize: () => true })
  const path = '/orders?tag=a&tag=b%26c&page[number]=3'
  const empty = JsonApiListResponse.parse(await (await app.request(path)).json())

  expect(empty.meta.pagination).toEqual({
    page: { number: 3, size: 20 },
    totalItems: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPrevPage: false,
  })
  expect(empty.links.prev).toBeNull()
  expect(empty.links.last).toBe('/orders?tag=a&tag=b%26c&page%5Bnumber%5D=1&page%5Bsize%5D=20')
  const created = await createOrder(app)
  const page = JsonApiListResponse.parse(await (await app.request(path)).json())

  expect(page.links.prev).toBe(empty.links.last)
  expect(await (await app.request(empty.links.last)).json()).toMatchObject({ data: [created] })
})

test('query validation identifies the original parameter without exposing its value', async () => {
  const app = await serve({ authorize: () => true })

  for (const [query, title, detail] of [
    ['page[number]=NaN', 'invalid page', 'page[number]'],
    ['page[size]=', 'invalid page', 'page[size]'],
    ['filter[total]=1&filter[total]=2', 'repeated query parameter', 'filter[total]'],
    ['filter[total]=bad&sort=missing&filter[total]=2', 'repeated query parameter', 'filter[total]'],
    ['filter[total]=bad&sort=name&sort=total', 'invalid filter value', 'filter[total]'],
  ] as const) {
    const response = await app.request(`/orders?${query}`)

    expect(response.status).toBe(422)
    expect(JsonApiErrorResponse.parse(await response.json())).toEqual({ errors: [{ status: 422, title, detail }] })
  }
})

test('list validates reserved query parameters and page boundaries', async () => {
  const app = await serve({ authorize: () => true })

  for (const query of [
    'page[number]=0',
    'page[size]=0',
    'page[size]=1.0',
    'page[size]=101',
    'page[number]=9007199254740992',
    'page[limit]=2',
    'filter[tenantId]=hidden',
    'filter[total]=5x',
    'sort=total,-total',
    'sort=missing',
    'sort=total&sort=name',
  ]) {
    expect((await app.request(`/orders?${query}`)).status, query).toBe(422)
  }

  for (const size of [1, 2, 99, 100]) {
    expect((await app.request(`/orders?page[size]=${size}`)).status).toBe(200)
  }
  const response = await app.request('/orders?page[number]=9007199254740991&page[size]=100')

  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ data: [], links: { next: null, prev: null } })
})

test('bad JSON, invalid fields and conflicts leave the original order unchanged', async () => {
  const app = await serve({ authorize: () => true })
  const created = await createOrder(app)

  for (const [method, path] of [
    ['POST', '/orders'],
    ['PATCH', `/orders/${created.id}`],
  ] as const) {
    expect((await app.request(path, { method, body: '{' })).status).toBe(400)

    for (const invalid of [{ total: 0 }, { tenantId: 'other' }, { id: created.id }, { extra: true }]) {
      const body = JSON.stringify({ ...order, ...invalid })

      expect((await app.request(path, { method, body })).status).toBe(422)
    }
  }

  for (const input of [
    { name: 'First order', reference: 'A123' },
    { ...order, createdAt: null },
    { ...order, updatedAt: null },
    { ...order, ['__proto__']: true },
    null,
    [],
  ]) {
    expect((await app.request('/orders', { method: 'POST', body: JSON.stringify(input) })).status).toBe(422)
  }
  const duplicate = await app.request('/orders', { method: 'POST', body: JSON.stringify(order) })

  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toMatchObject({ errors: [{ detail: 'reference' }] })
  expect(await (await app.request(`/orders/${created.id}`)).json()).toEqual({ data: created })
})

test('IDs that cannot exist in the datastore are treated as missing', async () => {
  const app = await serve({ authorize: () => true })

  for (const id of ['%20', 'order%00id']) {
    for (const method of ['GET', 'PATCH', 'DELETE']) {
      const body = method === 'PATCH' ? '{"quantity":2}' : undefined

      expect((await app.request(`/orders/${id}`, { method, body })).status).toBe(404)
    }
  }
})

test.each([
  { model: z.number().transform((value) => value * 2), sent: 2, stored: 4, patch: { quantity: 6 }, status: 422 },
  { model: z.string().transform(Number), sent: '3', stored: 3, patch: { name: 'Updated' }, status: 200 },
])(
  'PATCH evaluates refinements against the stored limit of $stored',
  async ({ model, sent, stored, patch, status }) => {
    const app = new FineServer({ datastore: new SqliteDatastore(':memory:') })
    const schema = Order.extend({
      limit: model,
      nested: z.object({ code: z.string().transform(Number) }).optional(),
    }).refine(async (value) => value.quantity <= value.limit)

    app.register(new Collection({ name: 'orders', schema }), { authorize: () => true })
    await app.open()
    const datastore = app.datastore

    onTestFinished(async () => {
      await app.close()
      await datastore.close()
    })
    const nested = typeof sent === 'string' ? { code: '9' } : undefined
    const created = await app.request('/orders', {
      method: 'POST',
      body: JSON.stringify({ ...order, limit: sent, nested }),
    })
    const { data } = JsonApiResponse.parse(await created.json())
    const path = `/orders/${data.id}`
    const updated = await app.request(path, { method: 'PATCH', body: JSON.stringify(patch) })

    expect(updated.status).toBe(status)
    const read = await app.request(path)

    expect(await read.json()).toMatchObject({
      data: {
        quantity: 1,
        limit: stored,
        ...(nested ? { name: 'Updated', nested: { code: 9 } } : { name: order.name }),
      },
    })
  },
)

test('a single GET fieldset keeps the ID and applies only to that request', async () => {
  const app = await serve({ authorize: () => true })
  const created = await createOrder(app)
  const path = `/orders/${created.id}`

  expect(await (await app.request(`${path}?fields=name,reference`)).json()).toEqual({
    data: { id: created.id, name: 'First order', reference: 'A123' },
  })
  expect(await (await app.request(`${path}?fields=`)).json()).toEqual({ data: { id: created.id } })
  expect(await (await app.request(path)).json()).toEqual({ data: created })
})

test('list fieldsets preserve filtering, sorting, totals and the selection across pages', async () => {
  const app = await serve({ authorize: () => true })
  const first = await createOrder(app)
  const second = await createOrder(app, { ...order, reference: 'B123', total: 10 })

  await createOrder(app, { ...order, reference: 'C123', total: 20, quantity: 2 })
  const response = await app.request('/orders?fields=reference&sort=-total&filter[quantity]=1&page[size]=1')
  const page = JsonApiListResponse.parse(await response.json())

  expect(page.data).toEqual([{ id: second.id, reference: 'B123' }])
  expect(page.meta.pagination.totalItems).toBe(2)
  const next = await app.request(z.string().parse(page.links.next))

  expect(JsonApiListResponse.parse(await next.json()).data).toEqual([{ id: first.id, reference: 'A123' }])
})

test('fieldsets select validated output and reject hidden and unknown fields alike', async () => {
  const app = new FineServer()
  const schema = Order.extend({
    labels: z.array(z.string()),
    password: z.string(),
  })
  const outputValidator = schema.omit({ id: true, password: true }).extend({
    reference: z.string().transform((value) => value.slice(-2)),
  })

  app.register(new Collection({ name: 'orders', schema, outputValidator }), { authorize: () => true })
  onTestFinished(() => app.close())
  await app.open()

  for (const field of ['id', 'password', 'missing', 'constructor']) {
    const result = await app.request(`/orders?fields=${field}`)

    expect(result.status).toBe(422)
    expect(await result.json()).toEqual({ errors: [{ status: 422, title: 'invalid fieldset', detail: 'fields' }] })
  }

  const created = await app.request('/orders', {
    method: 'POST',
    body: JSON.stringify({ ...order, labels: ['rush'], password: 'private' }),
  })

  expect(created.status).toBe(201)
  const page = JsonApiListResponse.parse(await (await app.request('/orders?fields=reference,labels')).json())

  expect(page.data).toEqual([{ reference: '23', labels: ['rush'] }])
  expect(JsonApiListResponse.parse(await (await app.request('/orders?fields=')).json()).data).toEqual([{}])
})

test('GET rejects repeated and malformed fieldsets before looking up an item or listing records', async () => {
  const app = await serve({ authorize: () => true })

  for (const path of ['/orders', '/orders/missing']) {
    for (const query of [
      'fields=name&fields=total',
      'fields=name,,total',
      'fields=,name',
      'fields=name,',
      'fields[customer]=name',
    ]) {
      expect((await app.request(`${path}?${query}`)).status, query).toBe(422)
    }
  }
})

test.each([
  [Number('1750000000000000000'), Number('1750000000000000300'), Number('1750000000000000500')],
  [0.099, 0.1, 0.101],
])('numeric comparisons agree at the middle of %p, %p and %p', async (below, bound, above) => {
  const app = await serve({ authorize: () => true })

  for (const total of [below, bound, above]) {
    await createOrder(app, { ...order, total, reference: String(total) })
  }

  for (const [operator, expected] of [
    ['eq', [bound]],
    ['lte', [below, bound]],
    ['gt', [above]],
    ['gte', [bound, above]],
    ['lt', [below]],
    ['ne', [below, above]],
  ] as const) {
    const response = await app.request(`/orders?filter[total][${operator}]=${bound}`)
    const page = JsonApiListResponse.parse(await response.json())

    expect(
      page.data.map((item) => item.total),
      operator,
    ).toEqual([...expected])
  }
})
