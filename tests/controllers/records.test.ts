import { afterEach, beforeEach, expect, test } from 'bun:test'
import { z } from 'zod'

import type { Domain, RequestContext } from '#server'
import { Controller } from '#controllers'
import { SqliteDatastore } from '#datastores'
import { JsonApiResponse } from '#models'
import { Collection, FineServer } from '#server'
import { Order } from '../../examples/06-data-models.ts'

let store: SqliteDatastore
let app: FineServer
const allow = { authorize: () => true }
const first = { name: 'First order', reference: '  A123 ', total: 5 }

beforeEach(() => {
  store = new SqliteDatastore(':memory:')
  app = new FineServer({ datastore: store })
})

afterEach(async () => {
  await app.close()
  await store.close()
})

/** Send the same order through a collection's write policy. */
function post(input = first) {
  return app.request('/orders', { method: 'POST', body: JSON.stringify(input) })
}

/** Create a record and obtain the ID assigned by the server. */
async function createOrder() {
  const response = await post()

  expect(response.status).toBe(201)

  return JsonApiResponse.extend({ data: Order }).parse(await response.json()).data
}

test.each([
  ['optional wrapper', Order.shape.reference.optional()],
  ['pipe input', Order.shape.reference.pipe(z.string())],
  [
    'pipe output',
    z
      .string()
      .meta({ constraints: { unique: false } })
      .pipe(Order.shape.reference),
  ],
] as const)('a unique mark on the %s applies to normalized values', async (_, reference) => {
  const schema = Order.extend({ reference })

  app.register(new Collection({ name: 'orders', schema }), allow)
  await app.open()
  await createOrder()
  const duplicate = await post({ ...first, reference: 'A123' })

  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toMatchObject({ errors: [{ detail: 'reference' }] })
})

test('a pipe output can disable uniqueness inherited from its input', async () => {
  const schema = Order.extend({
    reference: Order.shape.reference.pipe(z.string().meta({ constraints: { unique: false } })),
  })

  app.register(new Collection({ name: 'orders', schema }), allow)
  await app.open()
  await createOrder()
  expect((await createOrder()).reference).toBe('A123')
})

test('a wrapper can remove the last unique constraint when a datastore is reused', async () => {
  app.register(new Collection({ name: 'orders', schema: Order }), allow)
  await app.open()
  await createOrder()
  expect((await post()).status).toBe(409)
  await app.close()

  app = new FineServer({ datastore: store })
  const schema = Order.extend({
    reference: Order.shape.reference.optional().meta({ constraints: { unique: false } }),
  })

  app.register(new Collection({ name: 'orders', schema }), allow)
  await app.open()
  expect((await createOrder()).reference).toBe('A123')
})

test('GET strips legacy fields from stored records', async () => {
  app.register(new Collection({ name: 'orders', schema: Order }), allow)
  await app.open()
  const order = await createOrder()
  const legacy = { ...order, id: 'legacy', reference: 'old' }

  await store.scope({ solo: true }).create('orders', { ...legacy, secret: 'internal' })
  expect(await (await app.request('/orders/legacy')).json()).toEqual({ data: legacy })
})

test('PATCH validates the whole order and preserves untouched transformed values', async () => {
  const schema = Order.extend({
    name: z.string().transform(async (name) => `${name}!`),
  }).refine((order) => order.quantity <= order.total)

  app.register(new Collection({ name: 'orders', schema }), allow)
  await app.open()
  const created = await createOrder()
  const path = `/orders/${created.id}`
  const patch = { method: 'PATCH', body: '{"quantity":3}' }

  expect((await app.request(path, { ...patch, body: '{"quantity":6}' })).status).toBe(422)
  expect((await app.request('/orders/missing', patch)).status).toBe(404)
  const updated = await app.request(path, patch)
  const { data } = JsonApiResponse.extend({ data: Order }).parse(await updated.json())

  expect(data).toEqual({ ...created, name: 'First order!', quantity: 3, updatedAt: expect.any(String) })
  expect(await (await app.request(path)).json()).toEqual({ data })
})

test('an intervening PATCH wins over an in-flight validation', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const schema = Order.refine(async (order) => {
    if (order.total === 20) {
      entered.resolve()
      await release.promise
    }

    return true
  })

  app.register(new Collection({ name: 'orders', schema }), allow)
  await app.open()
  const created = await createOrder()
  const path = `/orders/${created.id}`
  const slow = app.request(path, { method: 'PATCH', body: '{"total":20}' })

  await entered.promise
  try {
    expect((await app.request(path, { method: 'PATCH', body: '{"total":10}' })).status).toBe(200)
  } finally {
    release.resolve()
  }
  expect((await slow).status).toBe(409)
  expect(await (await app.request(path)).json()).toMatchObject({ data: { total: 10 } })
})

test('an async refinement cannot add patch fields after input validation', async () => {
  let patch: Partial<Order> = {}

  class Custom extends Controller {
    /** Retain the actual input so the refinement can attempt to change it. */
    override async update<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string, input: unknown) {
      patch = input as Partial<Order>

      return super.update(c, collection, id, input)
    }
  }
  const schema = Order.extend({
    name: z.string().transform(async (name) => `${name}!`),
  }).refine(async () => {
    patch.name = 'Late addition'

    return true
  })

  app.register(new Collection({ name: 'orders', schema, controller: new Custom() }), allow)
  await app.open()
  const created = await createOrder()
  const response = await app.request(`/orders/${created.id}`, { method: 'PATCH', body: '{"quantity":2}' })

  expect(await response.json()).toMatchObject({ data: { name: 'First order!', quantity: 2 } })
})
