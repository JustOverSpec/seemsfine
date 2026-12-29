import { expect, spyOn, test } from 'bun:test'
import { z } from 'zod'

import { Collection, ConnectionError, FineServer, UniqueViolationError } from 'seemsfine'

import * as datastores from '#datastores'
import { Order } from '../../examples/06-data-models.ts'
import { runScript } from '../run-script.ts'

const orders = new Collection({ name: 'orders', schema: Order })

test('collections must be registered before startup begins', async () => {
  const app = new FineServer()
  const opening = app.open()

  try {
    expect(() => app.register(orders)).toThrow(/before.*open/)
    await opening
    expect(() => app.register(orders)).toThrow(/before.*open/)
  } finally {
    await app.close()
  }
})

test('a registered collection follows the server connection across open and close', async () => {
  const app = new FineServer()

  app.register(orders)

  expect((await app.request('/orders')).status).toBe(503)
  try {
    await app.open()
    expect((await app.request('/orders')).status).toBe(200)
  } finally {
    await app.close()
  }
  expect((await app.request('/orders')).status).toBe(503)
})

test('collection names must be unique literal URL segments', () => {
  const app = new FineServer()

  app.register(new Collection({ name: 'order-items', schema: Order, path: '/items' }))

  for (const name of ['order-items', '', '..', ':id', 'a/b', 'a\\b', 'a*', 'a?', '{a}', 'a\nb', 'a#', '%61']) {
    expect(() => app.register(new Collection({ name, schema: Order }))).toThrow(TypeError)
  }
})

test('each opening enforces the declared unique fields before admitting writes', async () => {
  const app = new FineServer()
  const input = { name: 'First order', reference: 'A123', total: 5 }
  const request = { method: 'POST', body: JSON.stringify(input) }

  app.register(orders)

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await app.open()
      expect((await app.request('/orders', request)).status).toBe(201)
      expect((await app.request('/orders', request)).status).toBe(409)
    } finally {
      await app.close()
    }
  }
})

test.each([true, false])('failed startup releases only server-owned connections (supplied = %s)', async (supplied) => {
  const datastore = datastores.createSqliteDatastore(':memory:')
  const records = datastore.getScopedOperations({ solo: true })

  await records.create('orders', { id: 'a', reference: 'A123' })
  await records.create('orders', { id: 'b', reference: 'A123' })
  const opening = spyOn(datastores, 'openDatastore').mockResolvedValueOnce(datastore)
  const app = new FineServer(supplied ? { datastore } : {})

  try {
    app.register(orders)
    await expect(app.open()).rejects.toBeInstanceOf(UniqueViolationError)
    expect((await app.request('/orders')).status).toBe(503)
    if (supplied) await datastore.ping()
    else await expect(datastore.ping()).rejects.toBeInstanceOf(ConnectionError)
  } finally {
    opening.mockRestore()
    await app.close()
    await datastore.close()
  }
})

test('Multi requires a trusted tenant and isolates reads, writes and uniqueness by owner', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { Collection, FineServer } from 'seemsfine'
    import { Controller } from 'seemsfine/controllers'
    import { Order } from './examples/06-data-models.ts'
    const app = new FineServer()
    class CustomController extends Controller {
      /** Skip super.get() to verify that the server checks the tenant before a custom read can return data. */
      async get() { return { name: 'custom' } }
    }
    const custom = new Collection({ name: 'custom', schema: Order, controller: CustomController })

    app.register(custom)
    app.register(new Collection({ name: 'orders', schema: Order, deletable: true }))
    const input = { name: 'First order', reference: 'A123', total: 5 }
    const post = name => app.request('http://' + name + '.seemsfine.localhost/orders', {
      method: 'POST', body: JSON.stringify(input)
    })
    await app.open()
    try {
      for (const name of ['blue', 'green']) {
        const created = await app.request('http://deployment.seemsfine.localhost/tenants', {
          method: 'POST', body: JSON.stringify({ name, domain: name + '.seemsfine.localhost' })
        })
        assert.equal(created.status, 201)
      }
      assert.equal((await post('missing')).status, 404)
      for (const owner of ['missing', 'deployment']) {
        assert.equal((await app.request('http://' + owner + '.seemsfine.localhost/custom/id')).status, 404)
      }
      const blue = await post('blue')
      assert.equal(blue.status, 201)
      const { data } = await blue.json()
      const blueOrders = 'http://blue.seemsfine.localhost/orders'
      const greenOrders = 'http://green.seemsfine.localhost/orders'
      const path = greenOrders + '/' + data.id
      assert.equal((await post('blue')).status, 409)
      assert.equal((await app.request(path)).status, 404)
      assert.equal((await app.request(path, { method: 'PATCH', body: '{"total":4}' })).status, 404)
      assert.equal((await app.request(path, { method: 'DELETE' })).status, 404)
      assert.equal((await (await app.request(greenOrders)).json()).meta.pagination.totalItems, 0)
      const green = await post('green')
      assert.equal(green.status, 201)
      assert.deepEqual(await (await app.request(blueOrders + '/' + data.id)).json(), { data })
      const { data: other } = await green.json()
      assert.equal((await app.request(blueOrders + '/' + other.id)).status, 404)
      assert.deepEqual(await (await app.request(greenOrders + '/' + other.id)).json(), { data: other })
    } finally {
      await app.close()
    }
  `

  runScript(script, { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_SQLITE_PATH: ':memory:' })
})

test('the Order example exposes its registered collection through HTTP', async () => {
  const { default: app } = await import('../../examples/07-model-persistence.ts')
  const datastore = app.datastore

  try {
    const input = { name: 'First order', reference: 'A123', total: 5 }
    const created = await app.request('/orders', { method: 'POST', body: JSON.stringify(input) })

    expect(created.status).toBe(201)
    const { data } = z.object({ data: Order }).parse(await created.json())
    const read = await app.request(`/orders/${data.id}`)

    expect(read.status).toBe(200)
    expect(await read.json()).toEqual({ data })
  } finally {
    await app.close()
    await datastore.close()
  }
})

test('named compound constraints report their name without disclosing conflicting values', async () => {
  const app = new FineServer()
  const schema = Order.extend({
    reference: z.string(),
    supplier: z.string(),
  }).meta({ constraints: { compoundUnique: [{ name: 'supplierReference', fields: ['supplier', 'reference'] }] } })
  const body = JSON.stringify({ name: 'First order', reference: 'A123', supplier: 'Acme', total: 5 })

  app.register(new Collection({ name: 'orders', schema }))
  try {
    await app.open()
    expect((await app.request('/orders', { method: 'POST', body })).status).toBe(201)
    const duplicate = await app.request('/orders', { method: 'POST', body })

    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toEqual({
      errors: [{ status: 409, title: 'uniqueness violation', detail: 'supplierReference' }],
    })
  } finally {
    await app.close()
  }
})

test('named individual constraints ignore ASCII case when requested beneath a wrapper', async () => {
  const app = new FineServer()
  const schema = Order.extend({
    reference: z
      .string()
      .meta({ constraints: { unique: { name: 'orderCode', caseSensitive: false, where: { quantity: 1 } } } })
      .optional(),
  })

  app.register(new Collection({ name: 'orders', schema }))
  try {
    await app.open()

    for (const reference of ['ÄA123', 'äa123']) {
      const body = JSON.stringify({ name: 'First order', total: 5, reference })

      expect((await app.request('/orders', { method: 'POST', body })).status).toBe(201)
    }

    const body = JSON.stringify({ name: 'Next order', total: 5, reference: 'Äa123' })
    const exempt = JSON.stringify({ name: 'Exempt order', total: 5, reference: 'Äa123', quantity: 2 })

    expect((await app.request('/orders', { method: 'POST', body: exempt })).status).toBe(201)
    const duplicate = await app.request('/orders', { method: 'POST', body })

    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toEqual({
      errors: [{ status: 409, title: 'uniqueness violation', detail: 'orderCode' }],
    })
  } finally {
    await app.close()
  }
})

test.each([
  { fields: [] },
  { fields: ['name'] },
  { fields: ['name', 'name'] },
  { fields: ['name', 'missing'] },
  { fields: ['name', 'total'], where: { missing: true } },
  { fields: ['name', 'total'], name: ' ' },
  { fields: ['name', 'total'], name: 'orderCode' },
])('startup rejects invalid unique declaration %j', async (constraint) => {
  const app = new FineServer()
  const schema = Order.extend({
    reference: z.string().meta({ constraints: { unique: { name: 'orderCode' } } }),
  }).meta({ constraints: { compoundUnique: [constraint] } })

  app.register(new Collection({ name: 'orders', schema }))
  try {
    await expect(app.open()).rejects.toBeInstanceOf(TypeError)
  } finally {
    await app.close()
  }
})

test('invalid individual options cannot silently turn into unconditional uniqueness', async () => {
  const app = new FineServer()
  const schema = Order.extend({
    // @ts-expect-error A field constraint cannot redirect uniqueness to a different field.
    reference: z.string().meta({ constraints: { unique: { fields: ['total'] } } }),
  })

  app.register(new Collection({ name: 'orders', schema }))
  try {
    await expect(app.open()).rejects.toBeInstanceOf(TypeError)
  } finally {
    await app.close()
  }
})

test.each([null, ''])('malformed compoundUnique %j preserves the existing constraints', async (compoundUnique) => {
  const datastore = datastores.createSqliteDatastore(':memory:')
  const records = datastore.getScopedOperations({ solo: true })
  const app = new FineServer({ datastore })
  // @ts-expect-error Supply a non-array value to check that failed startup preserves existing uniqueness rules.
  const schema = Order.meta({ constraints: { compoundUnique } })

  try {
    await datastore.enforceUnique('orders', [{ fields: ['name', 'total'] }])
    await records.create('orders', { id: 'a', name: 'Order', total: 5 })
    app.register(new Collection({ name: 'orders', schema }))
    await expect(app.open()).rejects.toBeInstanceOf(TypeError)
    await expect(records.create('orders', { id: 'b', name: 'Order', total: 5 })).rejects.toBeInstanceOf(
      UniqueViolationError,
    )
  } finally {
    await app.close()
    await datastore.close()
  }
})

test('only deletable collections register DELETE', async () => {
  const app = new FineServer()
  const items = new Collection({ name: 'items', schema: Order })
  const drafts = new Collection({ name: 'drafts', schema: Order, deletable: true })

  app.register(items)
  app.register(drafts)
  await app.open()
  try {
    for (const [path, expected] of [
      ['/items', 404],
      ['/drafts', 204],
    ] as const) {
      const created = await app.request(path, {
        method: 'POST',
        body: JSON.stringify({ name: 'New order', reference: 'A123', total: 5 }),
      })
      const { data } = z.object({ data: Order }).parse(await created.json())
      const item = `${path}/${data.id}`

      expect((await app.request(item, { method: 'DELETE' })).status).toBe(expected)
      expect((await app.request(item)).status).toBe(path === '/items' ? 200 : 404)
    }
  } finally {
    await app.close()
  }
})
