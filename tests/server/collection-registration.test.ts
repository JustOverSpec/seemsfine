import { expect, spyOn, test } from 'bun:test'
import { z } from 'zod'

import { Collection, ConnectionError, FineServer, UniqueViolationError } from 'seemsfine'

import * as datastores from '#datastores'
import { Order } from '../../examples/06-data-models.ts'

const orders = new Collection({ name: 'orders', schema: Order })
const allow = { authorize: () => true }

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

  app.register(orders, allow)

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

  app.register(orders, allow)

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
  const records = datastore.scope({ solo: true })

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
    const app = new FineServer({
      resolveDomain: hostname => ({
        hostname,
        tenantId: hostname.startsWith('missing.')
          ? undefined
          : hostname.startsWith('invalid.') ? 'bad' + String.fromCharCode(0) : hostname.split('.')[0],
      }),
    })
    class CustomController extends Controller {
      /** A custom read must still require a valid owner. */
      async get() { return { name: 'custom' } }
    }
    const custom = new Collection({ name: 'custom', schema: Order, controller: new CustomController() })

    app.register(custom, { authorize: () => true })
    app.register(new Collection({ name: 'orders', schema: Order }), { authorize: () => true })
    const input = { name: 'First order', reference: 'A123', total: 5 }
    const post = name => app.request('http://' + name + '.seemsfine.localhost/orders', {
      method: 'POST', body: JSON.stringify(input)
    })
    await app.open()
    try {
      assert.equal((await post('missing')).status, 403)
      for (const owner of ['missing', 'invalid']) {
        assert.equal((await app.request('http://' + owner + '.seemsfine.localhost/custom/id')).status, 403)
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
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_SQLITE_PATH: ':memory:' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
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
