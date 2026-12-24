import { afterEach, beforeEach, expect, test } from 'bun:test'
import { z } from 'zod'

import type { FineResource } from '#server'
import { SqliteDatastore } from '#datastores'
import { FineServer } from '#server'
import { Order } from '../../examples/06-data-models.ts'

let store: SqliteDatastore
let app: FineServer
let orders: FineResource<typeof Order>
const first = { name: 'First order', reference: '  A123 ', total: 5 }

beforeEach(() => {
  store = new SqliteDatastore(':memory:')
  app = new FineServer({ datastore: store })
  orders = app.resource('orders', Order)
})

afterEach(async () => {
  await app.close()
  await store.close()
})

test('creating an order stores its parsed values and generates a UUID and matching timestamps', async () => {
  await app.open()
  const order: Order = await orders.create(first)

  expect(order).toEqual({
    ...first,
    reference: 'A123',
    quantity: 1,
    id: z.uuid().parse(order.id),
    createdAt: z.iso.datetime().parse(order.createdAt),
    updatedAt: order.createdAt,
  })
  expect(await store.scope({ solo: true }).get('orders', order.id)).toEqual(order)
})

test('enforce the unique mark through wrappers on the normalized value', async () => {
  const model = Order.extend({
    reference: Order.shape.reference.optional(),
  })

  const wrapped = app.resource('wrapped', model)

  await app.open()
  await wrapped.create(first)
  await expect(wrapped.create({ ...first, reference: 'A123' })).rejects.toMatchObject({
    status: 409,
    detail: 'reference',
  })
})

test('a pipe uses the output uniqueness setting and falls back to the input when absent', async () => {
  const unique = Order.shape.reference
  const shared = z.string().meta({ constraints: { unique: false } })
  const byInput = app.resource('by-input', Order.extend({ reference: unique.pipe(z.string()) }))
  const byOutput = app.resource('by-output', Order.extend({ reference: shared.pipe(unique) }))
  const repeated = app.resource('repeated', Order.extend({ reference: unique.pipe(shared) }))

  await app.open()

  for (const orders of [byInput, byOutput]) {
    await orders.create(first)
    await expect(orders.create({ ...first, reference: 'A123' })).rejects.toMatchObject({
      status: 409,
      detail: 'reference',
    })
  }

  await repeated.create(first)
  await expect(repeated.create(first)).resolves.toMatchObject({ reference: 'A123' })
})

test('a wrapper can remove the last unique constraint when a datastore is reused', async () => {
  await app.open()
  await orders.create(first)
  await expect(orders.create(first)).rejects.toMatchObject({ status: 409, detail: 'reference' })
  await app.close()

  app = new FineServer({ datastore: store })
  const model = Order.extend({
    reference: Order.shape.reference.optional().meta({ constraints: { unique: false } }),
  })
  const reopened = app.resource('orders', model)

  await app.open()
  await expect(reopened.create(first)).resolves.toMatchObject({ reference: 'A123' })
})

test('get returns only model fields and treats absent IDs as missing', async () => {
  await app.open()
  const order = await orders.create(first)
  const records = store.scope({ solo: true })

  expect(await orders.get(order.id)).toEqual(order)
  await records.create('orders', { ...order, id: 'legacy', reference: 'old', secret: 'internal' })
  expect(await orders.get('legacy')).toEqual({ ...order, id: 'legacy', reference: 'old' })
  await expect(orders.get('missing')).rejects.toMatchObject({ status: 404 })
})

test('invalid, managed and unknown inputs are rejected before storage', async () => {
  await app.open()
  // @ts-expect-error The framework supplies the ID.
  await expect(orders.create({ ...first, id: crypto.randomUUID() })).rejects.toMatchObject({ status: 422 })
  // @ts-expect-error The model requires a total.
  await expect(orders.create({ name: 'First order', reference: 'A123' })).rejects.toMatchObject({ status: 422 })

  for (const input of [
    { ...first, createdAt: null },
    { ...first, updatedAt: undefined },
    { ...first, tenantId: 'blue' },
    { ...first, total: 0 },
    { ...first, ['__proto__']: true },
    null,
    [],
  ]) {
    await expect(orders.create(input as typeof first)).rejects.toMatchObject({ status: 422 })
  }
})

test('list reports the total before pagination and returns the selected Orders', async () => {
  await app.open()
  await orders.create(first)
  const second = await orders.create({ ...first, reference: 'B123' })
  const page = await orders.list({ offset: 1, limit: 1 })

  expect(page).toEqual({ records: [second], total: 2 })
})

test('delete removes the order, frees its reference and reports a missing ID', async () => {
  await app.open()
  const order = await orders.create(first)

  await orders.delete(order.id)
  await expect(orders.get(order.id)).rejects.toMatchObject({ status: 404 })
  await expect(orders.delete(order.id)).rejects.toMatchObject({ status: 404 })
  expect((await orders.create(first)).id).not.toBe(order.id)
})

test('updates validate the whole order and preserve untouched transformed values', async () => {
  const model = Order.extend({
    name: z.string().transform(async (name) => `${name}!`),
  }).refine((order) => order.quantity <= order.total)
  const custom = app.resource('custom', model)

  await app.open()
  const created = await custom.create(first)

  await expect(custom.update(created.id, { quantity: 6 })).rejects.toMatchObject({ status: 422 })
  await expect(custom.update('missing', { quantity: 2 })).rejects.toMatchObject({ status: 404 })
  const updated = await custom.update(created.id, { quantity: 3 })

  expect(updated).toEqual({ ...created, quantity: 3, updatedAt: z.iso.datetime().parse(updated.updatedAt) })
  expect(await custom.get(created.id)).toEqual(updated)
})

test('an intervening update wins over an in-flight validation', async () => {
  let created: Order
  const model = Order.refine(async (order) => {
    if (order.total !== 20) return true

    const scope = store.scope({ solo: true })

    await scope.update('slow', { ...created, total: 10 }, created)

    return true
  })
  const slow = app.resource('slow', model)

  await app.open()
  created = await slow.create(first)
  await expect(slow.update(created.id, { total: 20 })).rejects.toMatchObject({ status: 409 })
  expect((await slow.get(created.id)).total).toBe(10)
})

test('Solo refuses explicit tenant access', () => {
  expect(() => orders.forTenant('blue')).toThrow('MULTI')
})

test('Multi requires a tenant and isolates reads, writes and uniqueness by owner', () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      '--no-env-file',
      '-e',
      `
    import { expect } from 'bun:test'
    import { FineServer } from 'seemsfine'
    import { Order } from './examples/06-data-models.ts'
    const app = new FineServer({ resolveDomain: () => undefined })
    const orders = app.resource('orders', Order)
    await app.open()
    const first = ${JSON.stringify(first)}
    await expect(orders.create(first)).rejects.toThrow('forTenant')
    const blue = orders.forTenant('blue')
    const green = orders.forTenant('green')
    expect(() => blue.forTenant('green')).toThrow('already')
    const order = await blue.create(first)
    await expect(green.get(order.id)).rejects.toMatchObject({ status: 404 })
    await expect(green.update(order.id, { total: 4 })).rejects.toMatchObject({ status: 404 })
    await expect(green.delete(order.id)).rejects.toMatchObject({ status: 404 })
    expect((await green.list({ offset: 0, limit: 10 })).total).toBe(0)
    await green.create(first)
    expect(await blue.get(order.id)).toEqual(order)
    await app.close()
  `,
    ],
    {
      cwd: `${import.meta.dir}/../..`,
      env: { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_SQLITE_PATH: ':memory:', FINE_SERVER_SILENT_STARTUP: 'true' },
    },
  )

  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
})

test('models cannot declare the tenant field owned by the datastore', () => {
  const model = Order.extend({
    tenantId: z.string(),
  })

  expect(() => app.resource('reserved', model)).toThrow('tenantId')
})

test('an async refinement cannot add patch fields after input validation', async () => {
  const patch: Partial<Order> = { quantity: 2 }
  const model = Order.extend({
    name: z.string().transform(async (name) => `${name}!`),
  }).refine(async () => {
    patch.name = 'Late addition'

    return true
  })
  const custom = app.resource('custom', model)

  await app.open()
  const created = await custom.create(first)

  delete patch.name
  expect((await custom.update(created.id, patch)).name).toBe('First order!')
})
