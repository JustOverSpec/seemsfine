import { afterEach, beforeEach, expect, test } from 'bun:test'
import { z } from 'zod'

import type { Domain, RequestContext } from 'seemsfine'
import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { SqliteDatastore } from 'seemsfine/datastores'
import { JsonApiResponse, Resource } from 'seemsfine/models'

let datastore: SqliteDatastore
let app: FineServer
const allow = { authorize: () => true }
const Account = Resource.extend({
  password: z.string(),
  email: z.email(),
})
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

test('the selected controller receives the original request context on the configured collection path', async () => {
  class AccountController extends Controller {
    /** Echo the request ID without changing the default lookup. */
    override async get<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string) {
      c.header('X-Lookup', c.var.requestId)

      return super.get(c, collection, id)
    }
  }
  const accounts = new Collection({
    name: 'accounts',
    schema: Account,
    path: '/api/users',
    controller: new AccountController(),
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
  expect(await read.json()).toEqual({ data })
  expect((await app.request('/accounts')).status).toBe(404)
})

test('all HTTP responses exclude passwords even when the controller returns extra fields', async () => {
  class Custom extends Controller {
    /** Include a private value to check the final response boundary. */
    override async get<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string) {
      return { ...(await super.get(c, collection, id)), password: 'override', internal: 42 }
    }
  }

  app.register(new Collection({ name: 'users', schema: Account, controller: new Custom() }), allow)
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
  const schema = Resource.extend({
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
