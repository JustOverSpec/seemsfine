import { expect, test } from 'bun:test'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { Resource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

import { runScript } from '../run-script.ts'

test('describe reads registrations offline without starting services', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { Collection, FineServer } from 'seemsfine'
    import { Resource } from 'seemsfine/models'
    import { datastore, log } from 'seemsfine/services'
    const app = new FineServer()
    app.register(new Collection({ name: 'orders', schema: Resource, path: '/shop/orders' }))
    app.register(new Collection({ name: 'drafts', schema: Resource }))
    app.get('/custom', c => c.text('OK'))
    const description = await app.describe()
    assert.equal(description.deploymentMode, 'SOLO')
    assert.equal(description.deploymentDomain, 'seemsfine.localhost')
    assert.equal(description.tenants, undefined)
    assert.deepEqual(description.collections.map(({name, path}) => [name, path]),
      [['orders', '/shop/orders'], ['drafts', '/drafts']])
    assert.ok(description.collections.every(entry => !('hasAuthorization' in entry)))
    assert.throws(() => datastore.ping, /app.open/)
    assert.throws(() => log.info, /initializeLogger/)
  `,
    {},
  )
})

test('describe separates writable, returned and query fields and detaches constraints from the model', async () => {
  const schema = Resource.extend({
    code: z
      .string()
      .describe('Reference')
      .meta({ example: 'abc', constraints: { unique: true } }),
    price: z.number(),
    count: z.int().default(3),
    password: z.string(),
  }).meta({ constraints: { compoundUnique: [{ fields: ['code', 'price'], where: { count: 1 } }] } })
  const app = new FineServer()

  app.register(new Collection({ name: 'items', schema }))
  const description = await app.describe()
  const item = description.collections[0]

  if (!item) throw new Error('Expected items')
  expect(item.create).toMatchObject({
    properties: {
      enabled: { type: 'boolean', default: true },
      code: { description: 'Reference', example: 'abc' },
      price: { type: 'number' },
      count: { default: 3 },
    },
    required: ['code', 'price', 'password'],
    additionalProperties: false,
  })
  expect(item.create.properties).not.toHaveProperty('id')
  expect(item.update.required ?? []).toEqual([])
  expect(item.update.properties?.count).not.toHaveProperty('default')
  expect(item.output.properties).toMatchObject({ price: { type: 'number' }, id: { format: 'uuid' } })
  expect(item.output.properties).not.toHaveProperty('password')
  expect(item.queryFields).toEqual({
    id: 'string',
    enabled: 'boolean',
    createdAt: 'datetime',
    updatedAt: 'datetime',
    code: 'string',
    price: 'number',
    count: 'number',
  })
  expect(item.uniqueConstraints).toEqual(['code', { fields: ['code', 'price'], where: { count: 1 } }])
  expect(JSON.stringify(description)).not.toContain('constraints')
  expect(JSON.parse(JSON.stringify(description))).toEqual(description)
  const original = structuredClone(description)

  Object.assign(item.uniqueConstraints[1] ?? {}, { where: { count: 99 } })
  delete item.output.properties?.price
  expect(await app.describe()).toEqual(original)
})

test('describe validates links offline and distinguishes hidden references from eligible inclusions', async () => {
  const app = new FineServer()
  const shops = new Collection({ name: 'shops', schema: Resource, path: '/stores' })
  const schema = Resource.extend({
    stylistId: z.uuid().nullable(),
    ownerId: z.uuid(),
    shopId: z.uuid(),
  })

  class BookingController extends Controller {
    static readonly omit = ['ownerId']
  }

  const bookings = new Collection({
    name: 'bookings',
    schema,
    deletable: true,
    parent: { collection: shops, as: 'location', onDelete: 'cascade' },
    references: {
      stylistId: { collection: shops, as: 'stylist', onDelete: 'setNull' },
      ownerId: shops,
    },
    controller: BookingController,
  })

  app.register(bookings)
  await expect(app.describe()).rejects.toThrow('unregistered target shops')
  app.register(shops)
  const { collections } = await app.describe()

  expect(collections[0]?.deletable).toBe(true)
  expect(collections[1]?.deletable).toBe(false)
  expect(collections[0]?.path).toBe('/stores/:shopId/bookings')
  expect(collections[0]?.create.properties).not.toHaveProperty('shopId')
  expect(collections[0]?.output.properties).not.toHaveProperty('ownerId')
  expect(collections[0]?.queryFields).not.toHaveProperty('ownerId')
  expect(collections[0]?.relationships).toEqual([
    {
      field: 'shopId',
      target: 'shops',
      required: true,
      nullable: false,
      parent: true,
      alias: 'location',
      onDelete: 'cascade',
    },
    {
      field: 'stylistId',
      target: 'shops',
      required: true,
      nullable: true,
      parent: false,
      alias: 'stylist',
      onDelete: 'setNull',
    },
    { field: 'ownerId', target: 'shops', required: true, nullable: false, parent: false, onDelete: 'restrict' },
  ])
})

test('Multi describes management separately and rejects reserved application paths before startup', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { Collection, FineServer } from 'seemsfine'
    import { Resource } from 'seemsfine/models'
    const app = new FineServer()
    const description = await app.describe()
    assert.equal(description.deploymentMode, 'MULTI')
    assert.equal(description.deploymentDomain, 'shops.example')
    assert.deepEqual(description.collections, [])
    assert.equal(description.tenants.name, 'tenants')
    assert.equal('hasAuthorization' in description.tenants, false)
    assert.equal(description.tenants.create.properties.domain.type, 'string')
    app.register(new Collection({ name: 'orders', path: '/tenant', schema: Resource }))
    await assert.rejects(app.describe(), /Collection path .* is reserved/)
  `,
    { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_DEPLOYMENT_DOMAIN: 'SHOPS.EXAMPLE' },
  )
})

test('controller schemas describe the same strict writes and visible fields that the routes serve', async () => {
  const app = new FineServer()
  const schema = Resource.extend({
    amount: z.number(),
    privateNote: z.string().optional(),
  })
    .refine((item) => item.amount >= 0)
    .describe('A public item')

  class ItemController extends Controller {
    static readonly createInput = z.object({ amount: z.number().min(5) })
    static readonly updateInput = z.object({ amount: z.number().min(10) })
    static readonly omit = ['enabled', 'createdAt', 'updatedAt', 'privateNote']
  }

  app.register(new Collection({ name: 'items', schema, controller: ItemController }))
  const item = (await app.describe()).collections[0]

  expect(item?.output.description).toBe('A public item')
  expect(item?.create.properties).toEqual({ amount: { type: 'number', minimum: 5 } })
  expect(item?.update.properties).toEqual({ amount: { type: 'number', minimum: 10 } })
  expect(item?.create.additionalProperties).toBe(false)
  expect(item?.update.additionalProperties).toBe(false)
  await app.open()
  try {
    const document = await (await app.request('/openapi.json')).json()

    expect(document).toMatchObject({
      components: {
        schemas: {
          items_create: { required: ['amount'], additionalProperties: false },
          items_update: { required: ['amount'], additionalProperties: false },
          items_record: { required: ['id', 'amount'], additionalProperties: false },
        },
      },
    })
    expect(document).toHaveProperty('components.schemas.items_create.properties', item?.create.properties)
    expect(document).toHaveProperty('components.schemas.items_update.properties', item?.update.properties)
    expect(document).not.toHaveProperty('components.schemas.items_record.properties.privateNote')
    expect((await app.request('/items', { method: 'POST', body: '{"amount":4}' })).status).toBe(422)
    expect((await app.request('/items', { method: 'POST', body: '{"amount":5,"other":"x"}' })).status).toBe(422)
    const created = await app.request('/items', { method: 'POST', body: '{"amount":5}' })
    const { data } = ResourceResponse.parse(await created.json())

    expect(created.status).toBe(201)
    expect(data).toEqual({ id: expect.any(String), amount: 5 })
    const path = `/items/${data.id}`

    expect((await app.request(path, { method: 'PATCH', body: '{"amount":9}' })).status).toBe(422)
    const updated = await app.request(path, { method: 'PATCH', body: '{"amount":10}' })

    expect(updated.status).toBe(200)
    expect(await updated.json()).toEqual({ data: { id: data.id, amount: 10 } })
  } finally {
    await app.close()
  }
})

test('output describes only declared top-level fields while preserving loose nested objects', async () => {
  const schema = Resource.extend({ profile: z.looseObject({ name: z.string() }) }).loose()
  const app = new FineServer()

  app.register(new Collection({ name: 'profiles', schema }))
  const [profiles] = (await app.describe()).collections

  expect(profiles?.output.additionalProperties).toBe(false)
  expect(profiles?.output.properties?.profile).toMatchObject({ additionalProperties: {} })
})

test('describe retains model annotations and returns JSON values independent of nested examples', async () => {
  const example = { city: 'Lisbon' }
  const address = z.object({ city: z.string() }).meta({ example })
  const schema = Resource.extend({
    address,
    payload: z.unknown(),
    // Refer back to the order lazily so its schema can finish initializing before replies use it.
    get replies() {
      return z.array(schema).optional()
    },
  }).describe('An order')
  const app = new FineServer()

  app.register(new Collection({ name: 'orders', schema }))
  const output = (await app.describe()).collections[0]?.output

  expect(output).not.toHaveProperty('~standard')
  expect(output?.description).toBe('An order')
  expect(output?.properties?.replies).toMatchObject({ items: { $ref: '#' } })
  expect(output?.properties?.payload).toEqual({})
  const serialized = JSON.parse(JSON.stringify(output))
  const metadata = output?.properties?.address

  if (!metadata || typeof metadata === 'boolean') throw new Error('Expected address')
  Object.assign(metadata.example ?? {}, { city: 'Paris' })
  expect(example.city).toBe('Lisbon')
  expect((await app.describe()).collections[0]?.output).toEqual(serialized)
})

test('describing a running server reuses validated links without changing active inclusions', async () => {
  let checks = 0
  const shops = new Collection({ name: 'shops', schema: Resource })
  const schema = Resource.extend({
    shopId: z
      .uuid()
      .nullable()
      .refine((value) => {
        // Startup probes null for setNull links. A second probe would reveal that inspection rebuilt the graph.
        if (value === null) checks++

        return true
      }),
  })
  const app = new FineServer()
  const orders = new Collection({
    name: 'orders',
    schema,
    references: { shopId: { collection: shops, onDelete: 'setNull' } },
  })

  app.register(shops)
  app.register(orders)
  await app.open()
  try {
    expect(checks).toBe(1)
    const description = await app.describe()

    expect(checks).toBe(1)
    Object.assign(description.collections[1]?.relationships[0] ?? {}, { target: 'invalid' })
    expect((await app.describe()).collections[1]?.relationships[0]?.target).toBe('shops')
    expect((await app.request('/openapi.json')).status).toBe(200)
    expect((await app.request('/orders?include=shop')).status).toBe(200)
    expect(checks).toBe(1)
  } finally {
    await app.close()
  }
})

test('PATCH omits a shared field default but preserves it inside a supplied nested object', async () => {
  // Share one definition to catch accidental removal of the nested default when preparing the PATCH schema.
  const quantity = z.int().default(5).meta({ id: 'order/quantity' })
  const schema = Resource.extend({
    quantity,
    details: z.object({ quantity }),
  })
  const app = new FineServer()

  app.register(new Collection({ name: 'orders', schema }))
  const [orders] = (await app.describe()).collections

  expect(orders?.update.properties?.quantity).toMatchObject({ type: 'integer' })
  expect(orders?.update.properties?.quantity).not.toHaveProperty('default')
  expect(orders?.update.properties?.details).toMatchObject({
    properties: { quantity: { $ref: '#/$defs/order~1quantity' } },
  })
  expect(orders?.update.$defs?.['order/quantity']).toMatchObject({ default: 5 })
  expect(orders?.create.$defs?.['order/quantity']).toMatchObject({ default: 5 })
})

test('a running description reflects startup declarations and is rebuilt on reopen', async () => {
  let defaults = 0
  const label = z.string().describe('Original label')
  const schema = Resource.extend({ label, counter: z.number().default(() => ++defaults) })
  const app = new FineServer()

  app.register(new Collection({ name: 'items', schema }))
  await app.open()
  try {
    const reads = defaults

    expect(reads).toBeGreaterThan(0)
    z.globalRegistry.add(label, { description: 'Changed label' })
    const [item] = (await app.describe()).collections

    expect(item?.output.properties?.label).toMatchObject({ description: 'Original label' })
    delete item?.output.properties?.label
    expect((await app.describe()).collections[0]?.output.properties?.label).toMatchObject({
      description: 'Original label',
    })
    expect((await app.request('/openapi.json')).status).toBe(200)
    expect(defaults).toBe(reads)
    await app.close()
    await app.open()
    expect(defaults).toBeGreaterThan(reads)
    expect((await app.describe()).collections[0]?.output.properties?.label).toMatchObject({
      description: 'Changed label',
    })
  } finally {
    await app.close()
  }
})

test('without OpenAPI or MCP, only the first description evaluates defaults', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { z } from 'zod'
    import { Collection, FineServer } from 'seemsfine'
    import { Resource } from 'seemsfine/models'
    import { createOpenApi } from 'seemsfine/web'

    let defaults = 0
    const schema = Resource.extend({ counter: z.number().default(() => ++defaults) })
    const app = new FineServer()

    app.register(new Collection({ name: 'items', schema }))
    await app.open()
    assert.equal(defaults, 0)
    assert.equal((await app.request('/openapi.json')).status, 404)
    assert.equal((await app.request('/mcp')).status, 404)
    const snapshot = await app.describe()
    const reads = defaults

    assert.ok(reads > 0)
    assert.deepEqual(await app.describe(), snapshot)
    assert.equal(defaults, reads)
    await app.close()
    assert.ok(createOpenApi(await app.describe()).paths['/items'])
    `,
    { FINE_OPENAPI_ENABLED: 'false', FINE_MCP_ENABLED: 'false', FINE_SQLITE_PATH: ':memory:' },
  )
})
