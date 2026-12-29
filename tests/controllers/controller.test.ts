import { afterEach, beforeEach, expect, expectTypeOf, test } from 'bun:test'
import { z } from 'zod'

import type { RequestContext } from 'seemsfine'
import type { QueryInput, QueryParams } from 'seemsfine/controllers'
import type { TenantResource } from 'seemsfine/models'
import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { SqliteDatastore } from 'seemsfine/datastores'
import { NamedResource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

import type { OrderModel } from '../../examples/06-data-models.ts'
import { Order } from '../../examples/06-data-models.ts'

let datastore: SqliteDatastore
let app: FineServer
const Account = NamedResource.extend({
  password: z.string(),
  email: z.email(),
})

type Account = z.infer<typeof Account> // Type of a validated account record.
type AccountModel = typeof Account // Type of the Zod schema used by account controllers.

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

/** Send JSON through the public route so writes exercise request parsing and controller validation together. */
function write(path: string, body: unknown, method = 'POST') {
  return app.request(path, { method, body: JSON.stringify(body) })
}

test('controllers receive the same optional tenant in Solo and Multi', () => {
  type Context = Parameters<Controller<AccountModel>['get']>[0]

  expectTypeOf<Context['var']['tenant']>().toEqualTypeOf<Readonly<TenantResource> | undefined>()
})

test('the selected controller receives the original request context on the configured collection path', async () => {
  class AccountController extends Controller<AccountModel> {
    /** Expose request and collection details in headers to verify the override receives the original context. */
    override async get(c: RequestContext, id: string) {
      const user: Account = await super.get(c, id)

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

  app.register(accounts)
  await app.open()
  const created = await write('/api/users', account)

  expect(created.status).toBe(201)
  const { data } = ResourceResponse.parse(await created.json())
  const read = await app.request(`/api/users/${data.id}`)

  expect(read.status).toBe(200)
  expect(read.headers.get('X-Lookup')).toBeTruthy()
  expect(read.headers.get('X-Lookup')).toBe(read.headers.get('X-Request-Id'))
  expect(read.headers.get('X-Collection')).toBe('accounts')
  expect(await read.json()).toEqual({ data: { ...data, name: 'BOB' } })
  expect((await app.request('/accounts')).status).toBe(404)
})

test('a custom route cannot permanently delete a record through a controller without explicit opt-in', async () => {
  const accounts = new Collection({ name: 'users', schema: Account })

  app.register(accounts)
  app.delete('/custom/:id', async (c) => {
    await accounts.controller.delete(c, c.req.param('id'))

    return c.body(null, 204)
  })
  await app.open()
  const { data } = ResourceResponse.parse(await (await write('/users', account)).json())

  expect((await app.request(`/custom/${data.id}`, { method: 'DELETE' })).status).toBe(404)
  expect((await app.request(`/users/${data.id}`)).status).toBe(200)
})

test('reusing a controller class keeps writes and reads bound to their own collection', async () => {
  class AccountController extends Controller<AccountModel> {
    /** Report the bound collection so a controller shared across registrations would be detectable. */
    override async create(c: RequestContext, input: unknown) {
      c.header('X-Collection', this.collection.name)

      return super.create(c, input)
    }
  }
  const users = new Collection({ name: 'users', schema: Account, controller: AccountController, deletable: true })
  const staff = new Collection({ name: 'staff', schema: Account, controller: AccountController, deletable: true })

  app.register(users)
  app.register(staff)
  await app.open()
  const created = await write('/users', account)

  expect(created.status).toBe(201)
  expect(created.headers.get('X-Collection')).toBe('users')
  const { data } = ResourceResponse.parse(await created.json())

  expect(await (await app.request('/staff')).json()).toMatchObject({ data: [] })
  expect(await (await app.request('/users')).json()).toMatchObject({ data: [data] })
  expect((await app.request(`/staff/${data.id}`, { method: 'DELETE' })).status).toBe(404)
  expect((await app.request(`/users/${data.id}`, { method: 'DELETE' })).status).toBe(204)
})

test('all HTTP responses omit private fields even when a controller returns extra fields', async () => {
  class Custom extends Controller<AccountModel> {
    static readonly omit = ['email']

    /** Supply an undeclared key to check that custom reads use the same visibility rules. */
    override async get(c: RequestContext, id: string) {
      return {
        ...(await super.get(c, id)),
        password: 'override',
        internal: 42,
        /** Fail if selecting public fields triggers a private lookup. */
        get email(): string {
          throw new Error('Omitted email must not be read')
        },
      }
    }
  }

  app.register(new Collection({ name: 'users', schema: Account, controller: Custom }))
  await app.open()
  const created = ResourceResponse.parse(await (await write('/users', account)).json())
  const path = `/users/${created.data.id}`
  const read = await app.request(path)
  const updated = await write(path, { name: 'Changed' }, 'PATCH')
  const list = await app.request('/users')
  const { data } = (await list.json()) as { data: unknown[] }

  expect(read.status).toBe(200)

  for (const item of [
    created.data,
    ((await read.json()) as ResourceResponse).data,
    ((await updated.json()) as ResourceResponse).data,
    data[0],
  ]) {
    expect(item).toHaveProperty('name')
    expect(item).not.toHaveProperty('email')
    expect(item).not.toHaveProperty('password')
    expect(item).not.toHaveProperty('internal')
  }
})

test('a delayed request cannot write through a different server opened while middleware is pending', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  // A second database makes a write through the wrong server visible even when both register the same route.
  const nextStore = new SqliteDatastore(':memory:')
  const next = new FineServer({ datastore: nextStore })

  app.use('/users', async (_c, next) => {
    entered.resolve()
    await release.promise

    return next()
  })
  app.register(new Collection({ name: 'users', schema: Account }))
  await app.open()
  const pending = write('/users', account)

  await entered.promise
  await app.close()
  try {
    next.register(new Collection({ name: 'users', schema: Account }))
    await next.open()
    release.resolve()
    const response = await pending
    const result = await nextStore.getScopedOperations({ solo: true }).list('users', { offset: 0, limit: 10 })

    expect(result.total).toBe(0)
    expect(response.ok).toBe(false)
  } finally {
    await next.close()
    await nextStore.close()
  }
})

test('hidden fields cannot be used in a filter or sort', async () => {
  app.register(new Collection({ name: 'users', schema: Account }))
  await app.open()

  for (const query of ['filter[password]=private', 'sort=-password']) {
    expect((await app.request(`/users?${query}`)).status).toBe(422)
  }
})

test('inherited omissions prevent filtering and sorting on private fields', async () => {
  class PrivateAccounts extends Controller<AccountModel> {
    static readonly omit = ['email']
  }
  class Users extends PrivateAccounts {}

  app.register(new Collection({ name: 'users', schema: Account, controller: Users }))
  await app.open()
  const created = await write('/users', account)

  expect(await created.json()).not.toHaveProperty('data.email')
  expect((await app.request('/users?filter[email]=bob@example.com')).status).toBe(422)
  expect((await app.request('/users?sort=email')).status).toBe(422)
  const response = await app.request('/users?filter[name]=Bob&sort=name')

  expect(await response.json()).toMatchObject({ data: [{ name: 'Bob' }] })
})

test('omissions affect only top-level fields and leave nested and stored values intact', async () => {
  const profile = z.object({ code: z.number(), token: z.string(), password: z.string() })
  const schema = Account.extend({ token: z.string(), profile: profile.optional(), others: z.array(profile) })

  class Users extends Controller {
    static readonly omit = ['token']
  }

  app.register(new Collection({ name: 'users', schema, controller: Users }))
  await app.open()
  const item = { code: 4, token: 'nested', password: 'unchanged' }
  const body = { ...account, token: 'private', profile: item, others: [item, item] }
  const created = await write('/users', body)

  expect(created.status).toBe(201)
  const { data } = ResourceResponse.parse(await created.json())

  expect(data).not.toHaveProperty('token')
  expect(data).not.toHaveProperty('password')
  expect(data.profile).toEqual(item)
  expect(data.others).toEqual(body.others)
  expect(await (await app.request('/users')).json()).toMatchObject({ data: [data] })
  expect(await datastore.getScopedOperations({ solo: true }).get('users', z.uuid().parse(data.id))).toMatchObject(body)
})

test('custom create and update validators restrict fields and preserve resource checks and values', async () => {
  const fields = Account.extend({
    status: z.string().default('pending'),
  })
  const schema = fields.refine(async (value) => value.name !== 'Forbidden')

  class Users extends Controller {
    static readonly createInput = fields.pick({ name: true, email: true, password: true })
    static readonly updateInput = fields.pick({ name: true }).refine((value) => value.name !== 'Reserved')
  }
  const users = new Collection({ name: 'users', schema, controller: Users })

  app.register(users)
  await app.open()
  expect((await write('/users', { ...account, status: 'approved' })).status).toBe(422)
  const { data } = ResourceResponse.parse(await (await write('/users', account)).json())
  const path = `/users/${data.id}`

  expect(data).toMatchObject({ name: 'Bob', status: 'pending' })

  for (const patch of [{ name: 'Forbidden' }, { name: 'Reserved' }, { email: account.email }, { id: data.id }, {}]) {
    expect((await write(path, patch, 'PATCH')).status).toBe(422)
  }
  const updated = await write(path, { name: 'Sally' }, 'PATCH')

  expect(await updated.json()).toMatchObject({ data: { name: 'Sally', status: 'pending' } })
})

test('loose controller schemas still reject managed and unknown request fields', async () => {
  const shops = new Collection({ name: 'shops', schema: NamedResource })

  class Users extends Controller<AccountModel> {
    static readonly createInput = z.looseObject(Account.pick({ name: true, email: true, password: true }).shape)
    static readonly updateInput = z.object({ name: z.string() })
  }
  const users = new Collection({ name: 'users', schema: Account, parent: shops, controller: Users })

  app.register(shops)
  app.register(users)
  await app.open()
  const shop = ResourceResponse.parse(await (await write('/shops', { name: 'North' })).json())
  const path = `/shops/${shop.data.id}/users`

  for (const key of ['id', 'shopId', 'other']) {
    expect((await write(path, { ...account, [key]: 'forged' })).status).toBe(422)
  }
  const created = await write(path, account)

  expect(created.status).toBe(201)
  const { data } = ResourceResponse.parse(await created.json())

  expect(data.shopId).toBe(shop.data.id)
  const item = `${path}/${data.id}`

  expect((await write(item, { name: 'Bob', updatedAt: 'forged' }, 'PATCH')).status).toBe(422)
  expect((await write(item, { name: 'Sally' }, 'PATCH')).status).toBe(200)
})

test('PATCH leaves defaults on untouched fields alone', async () => {
  let defaults = 0
  let checks = 0
  const schema = Account.extend({
    value: z.number().default(() => ++defaults),
    name: z.string().refine(() => {
      checks++

      return true
    }),
  })

  // Isolate write-time defaults from the evaluations Zod performs when generating OpenAPI.
  app = new FineServer({ datastore, openApi: false })
  app.register(new Collection({ name: 'users', schema }))
  await app.open()
  const created = ResourceResponse.parse(await (await write('/users', account)).json())
  const updated = await write(`/users/${created.data.id}`, { name: 'Changed' }, 'PATCH')

  expect(await updated.json()).toMatchObject({ data: { value: 1 } })
  expect(defaults).toBe(1)
  expect(checks).toBe(2)
})

/** Parse the created order so later writes can use its server-assigned ID and stored values. */
async function createOrder() {
  const response = await write('/orders', first)

  expect(response.status).toBe(201)

  return ResourceResponse.extend({ data: Order }).parse(await response.json()).data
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
] as const)('a unique mark on the %s applies to the exact submitted value', async (_, reference) => {
  const schema = Order.extend({ reference })

  app.register(new Collection({ name: 'orders', schema }))
  await app.open()
  await createOrder()
  const duplicate = await write('/orders', first)

  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toMatchObject({ errors: [{ detail: 'reference' }] })
})

test('a pipe output can disable uniqueness inherited from its input', async () => {
  const schema = Order.extend({
    reference: Order.shape.reference.pipe(z.string().meta({ constraints: { unique: false } })),
  })

  app.register(new Collection({ name: 'orders', schema }))
  await app.open()
  await createOrder()
  expect((await createOrder()).reference).toBe(first.reference)
})

test('a wrapper can remove the last unique constraint when a datastore is reused', async () => {
  app.register(new Collection({ name: 'orders', schema: Order }))
  await app.open()
  await createOrder()
  expect((await write('/orders', first)).status).toBe(409)
  await app.close()

  app = new FineServer({ datastore })
  const schema = Order.extend({
    reference: Order.shape.reference.optional().meta({ constraints: { unique: false } }),
  })

  app.register(new Collection({ name: 'orders', schema }))
  await app.open()
  expect((await createOrder()).reference).toBe(first.reference)
})

test('GET strips legacy fields from stored records', async () => {
  app.register(new Collection({ name: 'orders', schema: Order }))
  await app.open()
  const order = await createOrder()
  const legacy = { ...order, id: 'legacy', reference: 'old' }
  const { enabled: _, ...beforeEnabled } = legacy

  await datastore.getScopedOperations({ solo: true }).create('orders', { ...beforeEnabled, secret: 'internal' })
  expect(await (await app.request('/orders/legacy')).json()).toEqual({ data: legacy })
})

test('PATCH validates the whole order and preserves untouched values', async () => {
  const schema = Order.refine((order) => order.quantity <= order.total)

  app.register(new Collection({ name: 'orders', schema }))
  await app.open()
  const created = await createOrder()
  const path = `/orders/${created.id}`
  const patch = { method: 'PATCH', body: '{"quantity":3}' }

  expect((await app.request(path, { ...patch, body: '{"quantity":6}' })).status).toBe(422)
  expect((await app.request('/orders/missing', patch)).status).toBe(404)
  const updated = await app.request(path, patch)
  const { data } = ResourceResponse.extend({ data: Order }).parse(await updated.json())

  expect(data).toEqual({ ...created, name: 'First order', quantity: 3, updatedAt: expect.any(String) })
  expect(await (await app.request(path)).json()).toEqual({ data })
})

test('an intervening PATCH wins over an in-flight validation', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  // Pause only the first PATCH after its read so the second can commit against the same original record.
  const schema = Order.refine(async (order) => {
    if (order.total === 20) {
      entered.resolve()
      await release.promise
    }

    return true
  })

  app.register(new Collection({ name: 'orders', schema }))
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

  class Custom extends Controller<OrderModel> {
    /** Keep the original patch to check whether a late mutation can slip past input validation. */
    override async update(c: RequestContext, id: string, input: unknown) {
      patch = input as Partial<Order>

      return super.update(c, id, input)
    }
  }
  const schema = Order.refine(async () => {
    patch.name = 'Late addition'

    return true
  })

  app.register(new Collection({ name: 'orders', schema, controller: Custom }))
  await app.open()
  const created = await createOrder()
  const response = await app.request(`/orders/${created.id}`, { method: 'PATCH', body: '{"quantity":2}' })

  expect(await response.json()).toMatchObject({ data: { name: 'First order', quantity: 2 } })
})

test('controller lists default to the first 20 records and accept partial pages and sorting', async () => {
  const orders = new Collection({ name: 'orders', schema: NamedResource })

  app.register(orders)
  app.get('/summary', async (c) => {
    const { records, total } = await orders.controller.list(c)
    const second = await orders.controller.list(c, { page: { number: 2 } })
    const firstTwo = await orders.controller.list(c, { page: { size: 2 } })
    const sorted = await orders.controller.list(c, { sort: [{ field: 'name', descending: true }] })

    return c.json({
      total,
      count: records.length,
      second: second.records.map((item) => item.name),
      firstTwo: firstTwo.records.map((item) => item.name),
      highest: sorted.records[0]?.name,
    })
  })
  await app.open()

  for (let i = 10; i <= 30; i++) {
    expect((await write('/orders', { name: String(i) })).status).toBe(201)
  }

  const result = await app.request('/summary')

  expect(result.status).toBe(200)
  expect(await result.json()).toEqual({ total: 21, count: 20, second: ['30'], firstTwo: ['10', '11'], highest: '30' })
})

test('controller lists infer temporal formats without changing the supplied filters', async () => {
  const schema = NamedResource.extend({
    date: z.iso.date(),
    time: z.iso.time(),
    startsAt: z.iso.datetime({ offset: true }).nullish(),
  })
  const bookings = new Collection({ name: 'bookings', schema })
  const start = '2030-01-07T10:00:00Z'
  const filter = Object.freeze({ field: 'startsAt', operator: 'lt', value: start } as const)

  app.register(bookings)
  app.get('/available', async (c) => {
    const { records } = await bookings.controller.list(c, {
      filters: [
        { field: 'date', operator: 'gte', value: '2030-01-07' },
        { field: 'time', operator: 'lt', value: '12:00' },
        filter,
      ],
    })

    return c.json(records.map((booking) => booking.name))
  })
  await app.open()
  // The slot starts at 09:00 UTC. Comparing the clock strings alone would put it after the 10:00 UTC cutoff.
  const slot = { name: 'Early', date: '2030-01-07', time: '11:00', startsAt: '2030-01-07T11:00:00+02:00' }

  for (const body of [
    slot,
    { ...slot, startsAt: start },
    { ...slot, time: '12:00' },
    { ...slot, date: '2030-01-06' },
  ]) {
    expect((await write('/bookings', body)).status).toBe(201)
  }
  const result = await app.request('/available')

  expect(result.status).toBe(200)
  expect(await result.json()).toEqual(['Early'])
  expect(filter).not.toHaveProperty('format')
})

test('controller lists validate programmatic filters and sort fields against the collection', async () => {
  const accounts = new Collection({ name: 'accounts', schema: Account })

  app.register(accounts)
  app.post('/search', async (c) => {
    const { total } = await accounts.controller.list(c, await c.req.json())

    return c.json({ total })
  })
  await app.open()
  expect((await write('/accounts', account)).status).toBe(201)

  for (const filter of [
    { field: 'name', value: 'Bob' },
    { field: 'name', operator: 'eq', value: 'Bob' },
  ]) {
    expect(await (await write('/search', { filters: [filter] })).json()).toEqual({ total: 1 })
  }

  for (const query of [
    { filters: [{ field: 'password', value: 'private' }] },
    { filters: [{ field: 'unknown', value: 'missing' }] },
    { filters: [{ field: 'name', value: 2 }] },
    { filters: [{ field: 'name', format: 'date', value: '2030-01-07' }] },
    { filters: [{ field: 'createdAt', format: 'time', value: '12:00' }] },
    { filters: [{ field: 'createdAt', operator: 'gt', value: 'invalid' }] },
    {
      filters: [
        { field: 'name', value: 'Bob' },
        { field: 'name', operator: 'eq', value: 'Bob' },
      ],
    },
    { filters: [null] },
    { sort: [{ field: 'password', descending: true }] },
    {
      sort: [
        { field: 'name', descending: false },
        { field: 'name', descending: true },
      ],
    },
    { page: { size: 101 } },
    { page: { number: 0 } },
  ]) {
    expect((await write('/search', query)).status, JSON.stringify(query)).toBe(422)
  }
})

test('registered GETs still supply resolved queries to existing list overrides', async () => {
  class AccountController extends Controller<AccountModel> {
    /** Echo the incoming query to verify that overrides receive defaults before the base controller runs. */
    override async list(c: RequestContext, query: QueryParams) {
      c.header('X-Query', JSON.stringify(query))

      return super.list(c, query)
    }
  }
  const accounts = new Collection({ name: 'accounts', schema: Account, controller: AccountController })

  expectTypeOf<{ page: { size: string } }>().not.toExtend<QueryInput>()
  app.register(accounts)
  await app.open()
  const response = await app.request('/accounts?filter[createdAt][gte]=2030-01-07T10:00:00Z')

  expect(response.status).toBe(200)
  expect(JSON.parse(response.headers.get('X-Query') ?? 'null')).toEqual({
    page: { number: 1, size: 20 },
    filters: [{ field: 'createdAt', operator: 'gte', value: '2030-01-07T10:00:00Z', format: 'datetime' }],
    sort: [],
  })
})

test('a controller override cannot introduce a hidden filter into a resolved HTTP query', async () => {
  class AccountController extends Controller<AccountModel> {
    /** Change a parsed query to verify that the base controller still enforces field visibility. */
    override async list(c: RequestContext, query: QueryParams) {
      query.filters.push({ field: 'password', value: 'private' })

      return super.list(c, query)
    }
  }

  app.register(new Collection({ name: 'accounts', schema: Account, controller: AccountController }))
  await app.open()
  expect((await app.request('/accounts')).status).toBe(422)
})

test('direct writes enforce controller schemas even when the collection has no registered routes', async () => {
  class Orders extends Controller<OrderModel> {
    static readonly createInput = Order.pick({ name: true, reference: true, total: true })
    static readonly updateInput = z.object({ quantity: z.int().min(2) })
  }
  const orders = new Collection({ name: 'orders', schema: Order, controller: Orders })

  app.post('/custom', async (c) => c.json(await orders.controller.create(c, await c.req.json()), 201))
  app.patch('/custom/:id', async (c) =>
    c.json(await orders.controller.update(c, c.req.param('id'), await c.req.json())),
  )
  await app.open()
  expect((await write('/custom', { ...first, quantity: 2 })).status).toBe(422)
  const created = await write('/custom', first)

  expect(created.status).toBe(201)
  const order = Order.parse(await created.json())
  const path = `/custom/${order.id}`

  expect((await write(path, { quantity: 1 }, 'PATCH')).status).toBe(422)
  expect(await (await write(path, { quantity: 2 }, 'PATCH')).json()).toMatchObject({ quantity: 2 })
})

test('a direct write rejects an unknown controller field before evaluating its default', async () => {
  class Users extends Controller<AccountModel> {
    static readonly createInput = z.object({
      other: z.string().default(() => {
        throw new Error('The default must never run')
      }),
    })
  }
  const users = new Collection({ name: 'users', schema: Account, controller: Users })

  app.post('/direct', async (c) => {
    // An invalid declaration must not blame the caller for sending the model's actual fields.
    for (const input of [account, {}]) {
      await expect(users.controller.create(c, input)).rejects.toThrow(
        new TypeError("Users.createInput cannot include the unknown field 'other'."),
      )
    }

    return c.body(null, 204)
  })
  await app.open()
  expect((await app.request('/direct', { method: 'POST' })).status).toBe(204)
})

test('a direct write cannot bypass collection checks by skipping registration', async () => {
  const schema = NamedResource.extend({ quantity: z.coerce.number() })
  const orders = new Collection({ name: 'orders', schema })

  app.post('/direct', async (c) => {
    await orders.controller.create(c, { name: 'Test', quantity: '2' })

    return c.body(null, 201)
  })
  await app.open()
  expect((await app.request('/direct', { method: 'POST' })).status).toBe(500)
  expect((await datastore.getScopedOperations({ solo: true }).list('orders', { offset: 0, limit: 1 })).total).toBe(0)
})

test('writes retain spaces, case and decomposed Unicode exactly as submitted', async () => {
  const schema = NamedResource.extend({ code: z.string() })
  const code = '  e\u0301 MixedCase  '

  app.register(new Collection({ name: 'orders', schema }))
  await app.open()
  const created = await write('/orders', { name: 'Test', code })

  expect(created.status).toBe(201)
  const { data } = ResourceResponse.parse(await created.json())

  expect(data.code).toBe(code)
  expect(await (await app.request(`/orders/${data.id}`)).json()).toMatchObject({ data: { code } })
})

test.each(['resource', 'input override'])(
  '%s strips unknown keys from nested objects on POST and PATCH',
  async (kind) => {
    const item = z.object({ code: z.string(), count: z.int().default(1) })
    const input = z.object({ name: z.string(), items: z.array(item) })
    // Let the model accept extra keys when testing the override so only the controller can strip them.
    const schema = NamedResource.extend({ items: z.array(kind === 'resource' ? item : item.loose()) })

    class Orders extends Controller {
      static readonly createInput = input
      static readonly updateInput = input.partial()
    }
    const controller = kind === 'input override' ? Orders : Controller

    app.register(new Collection({ name: 'orders', schema, controller }))
    await app.open()
    const created = await write('/orders', { name: 'Test', items: [{ code: '01', extra: 2 }] })

    expect(created.status).toBe(201)
    const { data } = ResourceResponse.parse(await created.json())
    const path = `/orders/${data.id}`

    expect(data.items).toEqual([{ code: '01', count: 1 }])
    const patch = await write(path, { items: [{ code: '02', extra: 3 }] }, 'PATCH')

    expect(patch.status).toBe(200)
    const saved = ResourceResponse.parse(await (await app.request(path)).json()).data

    expect(saved.items).toEqual([{ code: '02', count: 1 }])
  },
)

test('nested strict objects reject unknown keys while loose objects retain them', async () => {
  const shape = { code: z.string() }
  const schema = NamedResource.extend({
    product: z.strictObject(shape),
    details: z.looseObject(shape),
  })
  const extra = { code: '01', note: 'Rush' }

  app.register(new Collection({ name: 'orders', schema }))
  await app.open()
  expect((await write('/orders', { name: 'Test', product: extra, details: extra })).status).toBe(422)
  const created = await write('/orders', { name: 'Test', product: { code: '01' }, details: extra })
  const { data } = ResourceResponse.parse(await created.json())
  const path = `/orders/${data.id}`

  expect(data.details).toEqual(extra)
  expect((await write(path, { product: extra }, 'PATCH')).status).toBe(422)
  expect(await (await app.request(path)).json()).toEqual({ data })
})

test('direct writes check JSON compatibility after the schema discards unknown keys', async () => {
  const schema = NamedResource.extend({ settings: z.object({ label: z.string() }) })
  const orders = new Collection({ name: 'orders', schema })

  app.post('/direct', async (c) => {
    // A direct caller can pass a function that never belongs in the stored JSON record.
    const settings = { label: 'Local', format: () => 'private' }
    const record = await orders.controller.create(c, { name: 'First', settings })

    return c.json(record.settings, 201)
  })
  await app.open()
  const response = await app.request('/direct', { method: 'POST' })

  expect(response.status).toBe(201)
  expect(await response.json()).toEqual({ label: 'Local' })
})
