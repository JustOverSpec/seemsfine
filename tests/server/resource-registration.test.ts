import { expect, spyOn, test } from 'bun:test'
import { z } from 'zod'

import { ConnectionError, FineServer, UniqueViolationError } from 'seemsfine'

import * as datastores from '#datastores'
import { Order } from '../../examples/06-data-models.ts'

test('resources must be registered before startup begins', async () => {
  const app = new FineServer()
  const opening = app.open()

  try {
    expect(() => app.resource('orders', Order)).toThrow(/before.*open/)
    await opening
    expect(() => app.resource('orders', Order)).toThrow(/before.*open/)
  } finally {
    await app.close()
  }
})

test('a registered resource follows the server connection across open and close', async () => {
  const app = new FineServer()
  const orders = app.resource('orders', Order)
  const input = { name: 'First order', reference: 'A123', total: 5 }

  await expect(orders.create(input)).rejects.toThrow(/open/)
  try {
    await app.open()
    expect(await orders.create(input)).toMatchObject({ ...input, quantity: 1 })
  } finally {
    await app.close()
  }
  await expect(orders.create(input)).rejects.toThrow(/open/)
})

test('resource names must be unique literal URL segments', () => {
  const app = new FineServer()

  app.resource('order-items', Order)

  for (const name of ['order-items', '', '..', ':id', 'a/b', 'a\\b', 'a*', 'a?', '{a}', 'a\nb', 'a#', '%61']) {
    expect(() => app.resource(name, Order)).toThrow(TypeError)
  }
})

test('each opening enforces the declared unique fields before admitting writes', async () => {
  const app = new FineServer()
  const orders = app.resource('orders', Order)
  const input = { name: 'First order', reference: 'A123', total: 5 }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await app.open()
      await orders.create(input)
      await expect(orders.create(input)).rejects.toBeInstanceOf(UniqueViolationError)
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
    app.resource('orders', Order)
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

test('Multi uses the resolved tenant for HTTP and the same tenant for scoped programmatic access', () => {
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

    app.resource(custom, { authorize: () => true })
    const orders = app.resource('orders', Order, { authorize: () => true })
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
      assert.deepEqual(await orders.forTenant('blue').get(data.id), data)
      const green = await orders.forTenant('green').create(input)
      assert.equal((await app.request('http://blue.seemsfine.localhost/orders/' + green.id)).status, 404)
      assert.equal((await app.request('http://green.seemsfine.localhost/orders/' + green.id)).status, 200)
    } finally {
      await app.close()
    }
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_SQLITE_PATH: ':memory:' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
})

test('the Order example shares one collection between the typed handle and its HTTP routes', async () => {
  const { default: app, orders } = await import('../../examples/07-model-persistence.ts')
  const datastore = app.datastore

  try {
    const input = { name: 'First order', reference: 'A123', total: 5 }
    const order = await orders.create(input)
    const read = await app.request(`/orders/${order.id}`)

    expect(read.status).toBe(200)
    expect(await read.json()).toEqual({ data: order })
    const created = await app.request('/orders', {
      method: 'POST',
      body: JSON.stringify({ ...input, reference: 'B123' }),
    })

    expect(created.status).toBe(201)
    const { data } = z.object({ data: Order }).parse(await created.json())

    expect(await orders.get(data.id)).toEqual(data)
  } finally {
    await app.close()
    await datastore.close()
  }
})
