import { expect, test } from 'bun:test'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'
import { Resource } from 'seemsfine/models'

import { runScript } from '../run-script.ts'

const locations = new Collection({ name: 'locations', schema: Resource, path: '/sites', deletable: true })

test('nested collections take the parent ID from the path and preserve the application model', () => {
  const Room = Resource.extend({ code: z.string() })
    .refine((room) => room.code !== 'closed')
    .meta({ constraints: { compoundUnique: [{ fields: ['locationId', 'code'] }] } })
  const rooms = new Collection({ name: 'rooms', schema: Room, parent: locations, path: '/suites' })
  const id = crypto.randomUUID()
  const value = {
    id,
    locationId: id,
    enabled: true,
    code: 'A',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  expect(rooms.path).toBe('/sites/:locationId/suites')
  expect(rooms.createInputValidator.parse({ code: 'A' })).toEqual({ code: 'A', enabled: true })
  expect(rooms.updateInputValidator.safeParse({ locationId: id }).success).toBe(false)
  expect(rooms.schema.parse(value)).toEqual(value)
  expect(rooms.visibleFields.has('locationId')).toBe(true)
  expect(rooms.schema.safeParse({ ...value, code: 'closed' }).success).toBe(false)
  expect(rooms.schema.meta()).toEqual(Room.meta())
  expect(Room.shape).not.toHaveProperty('locationId')
})

const Booking = Resource.extend({
  customerId: z.uuid(),
  stylistId: z.uuid().nullish(),
  notes: z.string(),
  price: z.number(),
})

/** Check the startup error so invalid relationships cannot go unnoticed until the first request. */
async function rejectsStartup(collections: Collection[], reason: RegExp) {
  const app = new FineServer()

  for (const collection of collections) app.register(collection)

  try {
    await expect(app.open()).rejects.toThrow(reason)
  } finally {
    await app.close()
  }
}

test('a parent and each reference must be the actual registered collection instance', async () => {
  const other = new Collection({ name: 'locations', schema: Resource })

  await rejectsStartup([new Collection({ name: 'rooms', schema: Resource, parent: locations }), other], /locations/)
  await rejectsStartup(
    [new Collection({ name: 'bookings', schema: Booking, references: { customerId: locations } }), other],
    /locations/,
  )
})

test('relationships require a declared UUID field and a valid deletion policy', async () => {
  const invalid = [
    // @ts-expect-error Unknown reference fields fail during type checking and at startup for JavaScript callers.
    new Collection({ name: 'a', schema: Booking, references: { unknown: locations } }),
    new Collection({ name: 'b', schema: Booking, references: { price: locations } }),
    new Collection({ name: 'c', schema: Booking, references: { notes: locations } }),
    new Collection({
      name: 'd',
      schema: Booking,
      references: { customerId: { collection: locations, onDelete: 'setNull' } },
    }),
    // @ts-expect-error Pass a factory to verify that references must identify a concrete collection at startup.
    new Collection({ name: 'e', schema: Booking, references: { customerId: () => locations } }),
    new Collection({
      name: 'f',
      schema: Booking,
      // @ts-expect-error Reject an unknown deletion policy so it cannot silently disable integrity checks.
      references: { customerId: { collection: locations, onDelete: 'ignore' } },
    }),
    // @ts-expect-error Reject setNull because a nested record must always have a parent.
    new Collection({ name: 'g', schema: Booking, parent: { collection: locations, onDelete: 'setNull' } }),
    new Collection({ name: 'h', schema: Booking, parent: locations, parentIdField: 'stylistId' }),
    new Collection({
      name: 'i',
      schema: Booking,
      parent: locations,
      parentIdField: 'customerId',
      references: { customerId: locations },
    }),
  ]

  for (const collection of invalid) await rejectsStartup([locations, collection], /relationship/i)
})

test('a parent route cannot claim a read-only field declared by the child', () => {
  const schema = Resource.extend({ locationId: z.uuid().meta({ readOnly: true }) })

  expect(() => new Collection({ name: 'rooms', schema, parent: locations })).toThrow(/parent ID field/)
})

test('a read-only UUID cannot be used as a reference', async () => {
  const schema = Resource.extend({ locationId: z.uuid().meta({ readOnly: true }) })
  const rooms = new Collection({ name: 'rooms', schema, references: { locationId: locations } })

  await rejectsStartup([locations, rooms], /rooms.locationId/)
})

test('reserved or repeated parent parameters cannot obscure ownership in a nested route', () => {
  const rooms = new Collection({ name: 'rooms', schema: Resource, parent: locations })

  for (const parentIdField of ['locationId', 'id', 'createdAt', 'updatedAt', 'tenantId', '__proto__', 'room/id', '']) {
    expect(() => new Collection({ name: 'beds', schema: Resource, parent: rooms, parentIdField })).toThrow(TypeError)
  }
  expect(() => new Collection({ name: 'beds', schema: Resource, parentIdField: 'roomId' })).toThrow(TypeError)
  const single = new Collection({ name: 's', schema: Resource })

  expect(new Collection({ name: 'beds', schema: Resource, parent: single }).path).toBe('/s/:sId/beds')
})

test('startup rejects a cycle even when each collection is registered', async () => {
  const customers = new Collection({ name: 'customers', schema: Booking })
  const bookings = new Collection({ name: 'bookings', schema: Booking, references: { customerId: customers } })

  // Link the collections after construction to check that startup still catches cycles.
  Object.assign(customers.references, { stylistId: bookings })
  await rejectsStartup([bookings, customers], /cycle/i)
})

test('Multi resolves references within the request tenant regardless of registration order', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { z } from 'zod'
    import { Collection, FineServer } from 'seemsfine'
    import { Resource } from 'seemsfine/models'
    const app = new FineServer()
    const customers = new Collection({ name: 'customers', schema: Resource, deletable: true })
    const bookings = new Collection({
      name: 'bookings',
      schema: Resource.extend({ customerId: z.uuid() }),
      references: { customerId: customers },
    })
    const post = (path, body) => app.request('http://' + path, { method: 'POST', body: JSON.stringify(body) })

    app.use('/bookings', async (c, next) => {
      // Reassign the hostname between the source request and the included GET to catch a tenant switch.
      if (c.req.header('Reassign')) {
        const moved = await app.request('http://blue.seemsfine.localhost/tenant', {
          method: 'PATCH', body: JSON.stringify({ domain: 'moved.seemsfine.localhost' })
        })
        assert.equal(moved.status, 200)
        assert.equal((await post('deployment.seemsfine.localhost/tenants', {
          name: 'Replacement', domain: 'blue.seemsfine.localhost'
        })).status, 201)
      }
      return next()
    })
    app.register(bookings)
    app.register(customers)
    await app.open()
    try {
      for (const name of ['blue', 'green']) {
        const created = await post('deployment.seemsfine.localhost/tenants', { name, domain: name + '.seemsfine.localhost' })
        assert.equal(created.status, 201)
      }
      const { data } = await (await post('blue.seemsfine.localhost/customers', {})).json()
      const booking = { customerId: data.id }

      assert.equal((await post('green.seemsfine.localhost/bookings', booking)).status, 404)
      assert.equal((await post('blue.seemsfine.localhost/bookings', booking)).status, 201)
      const blue = await app.request('http://blue.seemsfine.localhost/bookings?include=customer')
      const green = await app.request('http://green.seemsfine.localhost/bookings?include=customer')

      assert.deepEqual((await blue.json()).data[0].customer, data)
      assert.deepEqual((await green.json()).data, [])
      const denied = await app.request('http://blue.seemsfine.localhost/bookings?include=customer', {
        headers: { Reassign: 'true' },
      })

      assert.equal(denied.status, 403)
      assert.equal((await denied.text()).includes(data.id), false)
      const deleted = await app.request('http://moved.seemsfine.localhost/customers/' + data.id, { method: 'DELETE' })

      assert.equal(deleted.status, 409)
    } finally {
      await app.close()
    }
  `

  runScript(script, { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_SQLITE_PATH: ':memory:' })
})

test('startup rejects a datastore that cannot enforce declared relationships', async () => {
  const datastore = createSqliteDatastore(':memory:')
  const { close, getScopedOperations, enforceUnique, ping } = datastore
  const app = new FineServer({ datastore: { close, getScopedOperations, enforceUnique, ping } })

  app.register(locations)
  app.register(new Collection({ name: 'rooms', schema: Resource, parent: locations }))
  try {
    await expect(app.open()).rejects.toThrow(/cannot enforce relationships/)
  } finally {
    await app.close()
    await datastore.close()
  }
})

test('nested paths reserve their routes even when parameter names differ or the parent registers last', async () => {
  const app = new FineServer()
  const options = { parent: locations, path: '/rooms', schema: Resource }

  app.register(new Collection({ ...options, name: 'rooms', parentIdField: 'siteId' }))
  expect(() => app.register(new Collection({ ...options, name: 'suites' }))).toThrow(/already in use/)
  expect(() => app.register(new Collection({ name: 'other', path: '/sites/42/rooms', schema: Resource }))).toThrow(
    /already in use/,
  )
  app.register(locations)
  try {
    await app.open()
  } finally {
    await app.close()
  }
})

test('setNull requires the reference field to accept null even after refinements', async () => {
  const schema = Resource.extend({
    stylistId: z
      .uuid()
      .nullable()
      .refine((id) => id !== null),
  })
  const bookings = new Collection({
    name: 'bookings',
    schema,
    references: { stylistId: { collection: locations, onDelete: 'setNull' } },
  })

  await rejectsStartup([locations, bookings], /setNull/)
})

test('invalid reference maps cannot silently remove constraints', () => {
  for (const references of [null, [], () => locations, new Map()]) {
    // @ts-expect-error Try malformed JavaScript inputs to ensure they cannot silently disable reference checks.
    expect(() => new Collection({ name: 'rooms', schema: Booking, references })).toThrow(/references/)
  }
})

test('a nested record follows its parent cascade and a separate nullable reference', async () => {
  const app = new FineServer()
  const stylists = new Collection({ name: 'stylists', schema: Resource, deletable: true })
  const bookings = new Collection({
    name: 'bookings',
    deletable: true,
    parent: { collection: locations, onDelete: 'cascade' },
    schema: Resource.extend({ stylistId: z.uuid().nullish() }),
    references: { stylistId: { collection: stylists, onDelete: 'setNull' } },
  })

  app.register(bookings)
  app.register(locations)
  app.register(stylists)

  /** Return the ID from each POST so deletion checks follow the exact records linked by the application. */
  async function post(path: string, body = {}) {
    const response = await app.request(path, { method: 'POST', body: JSON.stringify(body) })

    expect(response.status).toBe(201)

    return z.object({ data: Resource }).parse(await response.json()).data.id
  }

  try {
    await app.open()
    const location = await post('/sites')
    const stylistId = await post('/stylists')
    const path = `/sites/${location}/bookings`
    const id = await post(path, { stylistId })

    expect((await app.request(`/stylists/${stylistId}`, { method: 'DELETE' })).status).toBe(204)
    expect(await (await app.request(`${path}/${id}`)).json()).toMatchObject({ data: { id, stylistId: null } })
    expect((await app.request(`/sites/${location}`, { method: 'DELETE' })).status).toBe(204)
    expect(await app.datastore.getScopedOperations({ solo: true }).get('bookings', id)).toBeNull()
  } finally {
    await app.close()
  }
})

test.each([z.uuidv7(), z.string().uuid({ version: 'v5' })])(
  'startup rejects relationship fields that cannot hold the managed UUID version',
  async (field) => {
    const schema = Resource.extend({ siteId: field })
    const rooms = new Collection({ name: 'rooms', schema, parent: locations, parentIdField: 'siteId' })
    const bookings = new Collection({
      name: 'bookings',
      schema: Resource.extend({ siteId: field.nullish() }),
      references: { siteId: locations },
    })

    await rejectsStartup([locations, bookings], /siteId.*UUID/)
    await rejectsStartup([locations, rooms], /siteId.*UUID/)
  },
)

test('version 4 UUIDs are valid for parents and nullable references', async () => {
  const app = new FineServer()
  const rooms = new Collection({
    name: 'rooms',
    parent: locations,
    schema: Resource.extend({
      locationId: z.uuidv4(),
      otherId: z.string().uuid({ version: 'v4' }).nullish(),
    }),
    references: { otherId: locations },
  })

  app.register(locations)
  app.register(rooms)
  try {
    await app.open()
  } finally {
    await app.close()
  }
})

test.each(['parent', 'reference'])('a %s cascade cannot delete from a protected collection', async (kind) => {
  const app = new FineServer()
  const link = { collection: locations, onDelete: 'cascade' as const }
  const rooms = new Collection({
    name: 'rooms',
    schema: Resource.extend({ locationId: z.uuid() }),
    ...(kind === 'parent' ? { parent: link } : { references: { locationId: link } }),
  })

  app.register(locations)
  app.register(rooms)
  try {
    await expect(app.describe()).rejects.toThrow(/rooms.locationId.*cascade.*deletable/)
    await expect(app.open()).rejects.toThrow(/rooms.locationId.*cascade.*deletable/)
  } finally {
    await app.close()
  }
})
