import { afterEach, beforeEach, expect, expectTypeOf, test } from 'bun:test'
import { z } from 'zod'

import type { Domain, RequestContext } from 'seemsfine'
import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { SqliteDatastore } from 'seemsfine/datastores'
import { JsonApiResponse, NamedResource } from 'seemsfine/models'

import { Order } from '../../examples/06-data-models.ts'

let datastore: SqliteDatastore
let app: FineServer
const allow = { authorize: () => true }
const Account = NamedResource.extend({
  password: z.string(),
  email: z.email(),
})
const first = { name: 'First order', reference: '  A123 ', total: 5 }
const account = { name: 'Bob', email: 'bob@example.com', password: 'private' }

beforeEach(() => {
  datastore = new SqliteDatastore(':memory:')
  app = new FineServer({ datastore })
})

afterEach(async () => {
  await app.close()
  await datastore.close()
})

/** Send a JSON write through the same route a client would use. */
function write(path: string, body: unknown, method = 'POST') {
  return app.request(path, { method, body: JSON.stringify(body) })
}

test('a controller override cannot require a field specific to one server', () => {
  type RegionalLookup = (
    c: RequestContext<Domain & { region: string }>,
    id: string,
  ) => Promise<z.output<typeof Account>>

  expectTypeOf<RegionalLookup>().not.toExtend<Controller<typeof Account>['get']>()
})

test('the selected controller receives the original request context on the configured collection path', async () => {
  class AccountController extends Controller<typeof Account> {
    /** Use the configured collection and the typed record from the default lookup. */
    override async get(c: RequestContext, id: string) {
      const user = await super.get(c, id)

      c.header('X-Lookup', c.var.requestId)
      c.header('X-Collection', this.collection.name)

      return { ...user, name: user.name.toUpperCase() }
    }
  }
  const accounts = new Collection({
    name: 'accounts',
    schema: Account,
    path: '/api/users',
    controller: AccountController,
  })

  app.register(accounts, allow)
  await app.open()
  const created = await write('/api/users', account)

  expect(created.status).toBe(201)
  const { data } = JsonApiResponse.parse(await created.json())
  const read = await app.request(`/api/users/${data.id}`)

  expect(read.status).toBe(200)
  expect(read.headers.get('X-Lookup')).toBeTruthy()
  expect(read.headers.get('X-Lookup')).toBe(read.headers.get('X-Request-Id'))
  expect(read.headers.get('X-Collection')).toBe('accounts')
  expect(await read.json()).toEqual({ data: { ...data, name: 'BOB' } })
  expect((await app.request('/accounts')).status).toBe(404)
})

test('reusing a controller class keeps writes and reads bound to their own collection', async () => {
  class AccountController extends Controller<typeof Account> {
    /** Identify the collection that handled each write. */
    override async create(c: RequestContext, input: unknown) {
      c.header('X-Collection', this.collection.name)

      return super.create(c, input)
    }
  }
  const users = new Collection({ name: 'users', schema: Account, controller: AccountController })
  const staff = new Collection({ name: 'staff', schema: Account, controller: AccountController })

  app.register(users, allow)
  app.register(staff, allow)
  await app.open()
  const created = await write('/users', account)

  expect(created.status).toBe(201)
  expect(created.headers.get('X-Collection')).toBe('users')
  const { data } = JsonApiResponse.parse(await created.json())

  expect(await (await app.request('/staff')).json()).toMatchObject({ data: [] })
  expect(await (await app.request('/users')).json()).toMatchObject({ data: [data] })
  expect((await app.request(`/staff/${data.id}`, { method: 'DELETE' })).status).toBe(404)
  expect((await app.request(`/users/${data.id}`, { method: 'DELETE' })).status).toBe(204)
})

test('all HTTP responses exclude passwords even when the controller returns extra fields', async () => {
  class Custom extends Controller<typeof Account> {
    /** Include a private value to check the final response boundary. */
    override async get<D extends Domain>(c: RequestContext<D>, id: string) {
      return { ...(await super.get(c, id)), password: 'override', internal: 42 }
    }
  }

  app.register(new Collection({ name: 'users', schema: Account, controller: Custom }), allow)
  await app.open()
  const created = JsonApiResponse.parse(await (await write('/users', account)).json())
  const path = `/users/${created.data.id}`
  const read = await app.request(path)
  const updated = await write(path, { name: 'Changed' }, 'PATCH')
  const list = await app.request('/users')
  const { data } = (await list.json()) as { data: unknown[] }

  for (const item of [
    created.data,
    ((await read.json()) as JsonApiResponse).data,
    ((await updated.json()) as JsonApiResponse).data,
    data[0],
  ]) {
    expect(item).toMatchObject({ email: account.email })
    expect(item).not.toHaveProperty('password')
    expect(item).not.toHaveProperty('internal')
  }
})

test('a delayed request cannot write through a different server opened while awaiting authorization', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const nextStore = new SqliteDatastore(':memory:')
  const next = new FineServer({ datastore: nextStore })

  app.register(new Collection({ name: 'users', schema: Account }), {
    authorize: async () => {
      entered.resolve()
      await release.promise

      return true
    },
  })
  await app.open()
  const pending = write('/users', account)

  await entered.promise
  await app.close()
  try {
    next.register(new Collection({ name: 'users', schema: Account }), allow)
    await next.open()
    release.resolve()
    const response = await pending
    const result = await nextStore.scope({ solo: true }).list('users', { offset: 0, limit: 10 })

    expect(result.total).toBe(0)
    expect(response.ok).toBe(false)
  } finally {
    await next.close()
    await nextStore.close()
  }
})

test('hidden fields cannot be used in a filter or sort', async () => {
  app.register(new Collection({ name: 'users', schema: Account }), allow)
  await app.open()

  for (const query of ['filter[password]=private', 'sort=-password']) {
    expect((await app.request(`/users?${query}`)).status).toBe(422)
  }
})

test('only unchanged output fields can be filtered and sorted by their stored values', async () => {
  const outputValidator = Account.omit({ password: true }).extend({
    email: z.string().transform(() => 'redacted'),
  })

  app.register(new Collection({ name: 'users', schema: Account, outputValidator }), allow)
  await app.open()
  const created = await write('/users', account)

  expect(await created.json()).toMatchObject({ data: { email: 'redacted' } })
  expect((await app.request('/users?filter[email]=bob@example.com')).status).toBe(422)
  expect((await app.request('/users?sort=email')).status).toBe(422)
  const response = await app.request('/users?filter[name]=Bob&sort=name')

  expect(await response.json()).toMatchObject({ data: [{ name: 'Bob' }] })
})

test('an output override narrows objects and transforms only replaced fields', async () => {
  const profile = z.object({
    count: z.string().transform(Number),
    token: z.string(),
  })
  const schema = Account.extend({
    profile,
    name: z.string().transform((name) => `${name}!`),
  })
  const outputValidator = schema.omit({ password: true }).extend({
    profile: profile.omit({ token: true }),
    email: z.string().transform(async () => 'redacted'),
  })

  app.register(new Collection({ name: 'users', schema, outputValidator }), allow)
  await app.open()
  const created = await write('/users', { ...account, profile: { count: '5', token: 'private' } })
  const { data } = JsonApiResponse.parse(await created.json())

  expect(data).toMatchObject({ name: 'Bob!', email: 'redacted' })
  expect(data.profile).toEqual({ count: 5 })
  expect(data).not.toHaveProperty('password')
  expect(await (await app.request('/users')).json()).toMatchObject({ data: [data] })
})

test('nested output projections preserve transforms and wrapper refinements', async () => {
  const profile = z.object({
    code: z.string().transform(Number),
    secret: z.string(),
  })
  const visible = profile.omit({ secret: true })
  const schema = NamedResource.extend({
    primary: profile.optional(),
    secondary: profile.nullable(),
    others: z.array(profile),
  })
  const outputValidator = schema.extend({
    primary: visible.optional(),
    secondary: visible.nullable(),
    others: z.array(visible).max(1),
  })

  app.register(new Collection({ name: 'users', schema, outputValidator }), allow)
  await app.open()
  const item = { code: '4', secret: 'private' }
  const body = { name: 'Bob', primary: item, secondary: item, others: [item] }
  const created = await write('/users', body)

  expect(created.status).toBe(201)
  const { data } = JsonApiResponse.parse(await created.json())

  expect(data.primary).toEqual({ code: 4 })
  expect(data.secondary).toEqual({ code: 4 })
  expect(data.others).toEqual([{ code: 4 }])
  expect((await write('/users', { ...body, others: [item, item] })).status).toBe(500)
})

test('custom create and update validators restrict fields and preserve resource checks and transforms', async () => {
  const fields = Account.extend({
    name: z.string().transform((name) => `${name}!`),
    status: z.string().default('pending'),
  })
  const schema = fields.refine(async (value) => value.name !== 'Forbidden!')
  const createInputValidator = fields.pick({ name: true, email: true, password: true })
  const updateInputValidator = fields.pick({ name: true }).refine((value) => value.name !== 'Reserved!')
  const users = new Collection({ name: 'users', schema, createInputValidator, updateInputValidator })

  app.register(users, allow)
  await app.open()
  expect((await write('/users', { ...account, status: 'approved' })).status).toBe(422)
  const { data } = JsonApiResponse.parse(await (await write('/users', account)).json())
  const path = `/users/${data.id}`

  expect(data).toMatchObject({ name: 'Bob!', status: 'pending' })

  for (const patch of [{ name: 'Forbidden' }, { name: 'Reserved' }, { email: account.email }, { id: data.id }, {}]) {
    expect((await write(path, patch, 'PATCH')).status).toBe(422)
  }
  const updated = await write(path, { name: 'Sally' }, 'PATCH')

  expect(await updated.json()).toMatchObject({ data: { name: 'Sally!', status: 'pending' } })
})

test('PATCH leaves defaults on untouched fields alone', async () => {
  let defaults = 0
  const schema = Account.extend({ value: z.number().default(() => ++defaults) })

  app.register(new Collection({ name: 'users', schema }), allow)
  await app.open()
  const created = JsonApiResponse.parse(await (await write('/users', account)).json())
  const updated = await write(`/users/${created.data.id}`, { name: 'Changed' }, 'PATCH')

  expect(await updated.json()).toMatchObject({ data: { value: 1 } })
  expect(defaults).toBe(1)
})

/** Create a record and obtain the ID assigned by the server. */
async function createOrder() {
  const response = await write('/orders', first)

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
  const duplicate = await write('/orders', { ...first, reference: 'A123' })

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
  expect((await write('/orders', first)).status).toBe(409)
  await app.close()

  app = new FineServer({ datastore })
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

  await datastore.scope({ solo: true }).create('orders', { ...legacy, secret: 'internal' })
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

  class Custom extends Controller<typeof schema> {
    /** Retain the actual input so the refinement can attempt to change it. */
    override async update(c: RequestContext, id: string, input: unknown) {
      patch = input as Partial<Order>

      return super.update(c, id, input)
    }
  }
  const schema = Order.extend({
    name: z.string().transform(async (name) => `${name}!`),
  }).refine(async () => {
    patch.name = 'Late addition'

    return true
  })

  app.register(new Collection({ name: 'orders', schema, controller: Custom }), allow)
  await app.open()
  const created = await createOrder()
  const response = await app.request(`/orders/${created.id}`, { method: 'PATCH', body: '{"quantity":2}' })

  expect(await response.json()).toMatchObject({ data: { name: 'First order!', quantity: 2 } })
})
