import { expect, onTestFinished, spyOn, test } from 'bun:test'
import { Hono } from 'hono'
import { z } from 'zod'

import type { RequestContext } from 'seemsfine'
import type { ParentIds } from 'seemsfine/controllers'
import type { NamedResourceModel } from 'seemsfine/models'
import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { createSqliteDatastore } from 'seemsfine/datastores'
import { NamedResource, Resource } from 'seemsfine/models'
import { ListResponse, ResourceResponse } from 'seemsfine/web'

const Stylist = NamedResource.extend({ password: z.string() })
const Booking = Resource.extend({ stylistId: z.uuid().nullish() })

/** Register cleanup before startup so a failed test cannot leave the active server blocking the next one. */
async function open(app: FineServer) {
  onTestFinished(() => app.close())
  await app.open()

  return app
}

/** Create records through the API so inclusion tests can compare them with their public representation. */
async function create(app: FineServer, path: string, body: object) {
  const response = await app.request(path, { method: 'POST', body: JSON.stringify(body) })

  expect(response.status).toBe(201)

  return ResourceResponse.parse(await response.json()).data
}

test('a single booking expands a stylist independently of primary field selection', async () => {
  const app = new FineServer()
  const stylists = new Collection({ name: 'stylists', schema: Stylist })
  const bookings = new Collection({ name: 'bookings', schema: Booking, references: { stylistId: stylists } })

  app.register(bookings)
  app.register(stylists)
  await open(app)
  const stylist = await create(app, '/stylists', { name: 'Sarah', password: 'private' })
  const booking = await create(app, '/bookings', { stylistId: stylist.id })
  const path = `/bookings/${booking.id}`

  expect(await (await app.request(`${path}?fields=&include=stylist`)).json()).toEqual({
    data: { id: booking.id, stylist },
  })
  expect(await (await app.request(`${path}?fields=&include=stylist&fields[stylist]=name`)).json()).toEqual({
    data: { id: booking.id, stylist: { id: stylist.id, name: 'Sarah' } },
  })
  expect(await (await app.request(path)).json()).toEqual({ data: booking })
})

test('a list includes a parent and an optional aliased reference and preserves the query on the next page', async () => {
  const app = new FineServer()
  const locations = new Collection({ name: 'locations', schema: NamedResource })
  const stylists = new Collection({ name: 'stylists', schema: NamedResource })
  const bookings = new Collection({
    name: 'bookings',
    schema: Booking,
    parent: { collection: locations, as: 'site' },
    references: { stylistId: { collection: stylists, as: 'artist' } },
  })

  for (const collection of [bookings, locations, stylists]) app.register(collection)
  await open(app)
  const site = await create(app, '/locations', { name: 'North' })
  const artist = await create(app, '/stylists', { name: 'Sarah' })
  const path = `/locations/${site.id}/bookings`
  const booking = await create(app, path, { stylistId: artist.id })
  const cancelled = await create(app, path, { stylistId: null })
  const waiting = await create(app, path, {})
  const query = 'include=site,artist&fields[site]=&fields[artist]=name&page[size]=1'
  const page = ListResponse.parse(await (await app.request(`${path}?${query}`)).json())

  expect(page.data).toEqual([{ ...booking, site: { id: site.id }, artist: { id: artist.id, name: 'Sarah' } }])
  const next = ListResponse.parse(await (await app.request(z.string().parse(page.links.next))).json())

  expect(next.data).toEqual([{ ...cancelled, site: { id: site.id }, artist: null }])
  expect(ListResponse.parse(await (await app.request(z.string().parse(next.links.next))).json()).data).toEqual([
    { ...waiting, site: { id: site.id }, artist: null },
  ])
})

test('relationship fieldsets require an included alias and permitted target fields before lookup', async () => {
  const app = new FineServer()
  const stylists = new Collection({ name: 'stylists', schema: Stylist })
  const bookings = new Collection({
    name: 'bookings',
    schema: Booking,
    references: { stylistId: { collection: stylists, as: 'artist' } },
  })

  app.register(stylists)
  app.register(bookings)
  await open(app)

  for (const path of ['/bookings', '/bookings/missing']) {
    for (const query of [
      'fields[artist]=name',
      'include=&fields[artist]=name',
      'include=artist&fields[stylist]=name',
      'include=artist&fields[artist][other]=name',
      'include=artist&fields[artist=name',
      'include=artist&fields[]=name',
      'include=artist&fields[artist]=&fields[artist]=name',
    ]) {
      expect((await app.request(`${path}?${query}`)).status, query).toBe(422)
    }

    for (const field of ['password', 'unknown', 'name,,id', 'stylistId']) {
      const response = await app.request(`${path}?include=artist&fields[artist]=${field}`)

      expect(response.status).toBe(422)
      expect(await response.json()).toEqual({
        errors: [{ status: 422, title: 'invalid fieldset', detail: 'fields[artist]' }],
      })
    }
  }
})

test('include validates before lookup and treats omitted IDs like unknown relationships', async () => {
  const app = new FineServer()
  const staff = new Collection({ name: 'staff', schema: NamedResource })
  const schema = Booking.extend({ managerId: z.uuid() })

  class BookingController extends Controller {
    static readonly omit = ['managerId', 'stylistId']
  }

  const bookings = new Collection({
    name: 'bookings',
    schema,
    controller: BookingController,
    references: { stylistId: staff, managerId: staff },
  })

  app.register(staff)
  app.register(bookings)
  await open(app)

  for (const path of ['/bookings', '/bookings/missing']) {
    for (const query of [
      'include=manager',
      'include=stylist',
      'include=missing',
      'include=manager.team',
      'include=,',
      'include=&include=',
      'include[other]=a',
    ]) {
      expect((await app.request(`${path}?${query}`)).status, query).toBe(422)
    }
  }
  expect((await app.request('/bookings?include=')).status).toBe(200)
  const body = JSON.stringify({ managerId: crypto.randomUUID() })

  expect((await app.request('/bookings', { method: 'POST', body })).status).toBe(404)
})

test('startup rejects unsafe expansion names and collisions with hidden fields, visible fields and other links', async () => {
  const staff = new Collection({ name: 'staff', schema: NamedResource })
  const schema = Booking.extend({ stylist: z.string(), visible: z.string(), otherId: z.uuid() })

  class BookingController extends Controller {
    static readonly omit = ['stylist']
  }

  for (const alias of [undefined, '', 'constructor', '__proto__', 'other', 'visible', 'a.b', 'a,b']) {
    const app = new FineServer()
    const bookings = new Collection({
      name: 'bookings',
      schema,
      controller: BookingController,
      references: { stylistId: { collection: staff, as: alias }, otherId: staff },
    })

    app.register(staff)
    app.register(bookings)
    try {
      await expect(app.open()).rejects.toThrow(/inclusion name/i)
    } finally {
      await app.close()
    }
  }
})

test('empty lists and null references need no target GET while populated links still run target middleware', async () => {
  const app = new FineServer()
  const stylists = new Collection({ name: 'stylists', schema: NamedResource })
  const bookings = new Collection({ name: 'bookings', schema: Booking, references: { stylistId: stylists } })

  app.use('/stylists/:id', async (c) => c.body(null, 403))
  app.register(stylists)
  app.register(bookings)
  await open(app)
  expect(await (await app.request('/bookings?include=stylist')).json()).toMatchObject({ data: [] })
  const empty = await create(app, '/bookings', {})

  expect(await (await app.request(`/bookings/${empty.id}?include=stylist`)).json()).toEqual({
    data: { ...empty, stylist: null },
  })
  const stylist = await create(app, '/stylists', { name: 'Sarah' })

  await create(app, '/bookings', { stylistId: stylist.id })
  expect((await app.request('/bookings?include=stylist&fields[stylist]=')).status).toBe(403)
})

test('a failing target GET reports a private server error for direct and included reads', async () => {
  class Stylists extends Controller<NamedResourceModel> {
    /** Simulate a real lookup failure after the source link has already been verified. */
    override async get(): Promise<never> {
      throw new Error('Private lookup failure')
    }
  }
  const app = new FineServer()
  const stylists = new Collection({ name: 'stylists', schema: NamedResource, controller: Stylists })

  app.register(stylists)
  app.register(new Collection({ name: 'bookings', schema: Booking, references: { stylistId: stylists } }))
  await open(app)
  const stylist = await create(app, '/stylists', { name: 'Sarah' })
  const booking = await create(app, '/bookings', { stylistId: stylist.id })

  for (const path of [`/stylists/${stylist.id}`, `/bookings/${booking.id}?include=stylist`]) {
    const response = await app.request(path)

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      errors: [{ status: 500, title: 'Internal Server Error', detail: 'An unexpected error occurred' }],
    })
  }
})

test('multiple links batch each target once and run its custom GET once per distinct ID', async () => {
  const store = createSqliteDatastore(':memory:')
  const app = new FineServer({ datastore: store })
  const calls: string[] = []
  const reads: string[] = []
  const { getScopedOperations } = store

  spyOn(store, 'getScopedOperations').mockImplementation((owner) => {
    const operations = getScopedOperations(owner)
    const { get, getByIds } = operations

    // Record each batch size to detect repeated lookups for links to the same person.
    operations.getByIds = (name, ids) => {
      calls.push(`${name}:${ids.length}`)

      return getByIds(name, ids)
    }
    // Track individual reads too, since they would bypass batching.
    operations.get = (name, id) => {
      calls.push(`single ${name}`)

      return get(name, id)
    }

    return operations
  })
  class PersonController extends Controller<NamedResourceModel> {
    static readonly omit = ['id', 'enabled', 'createdAt', 'updatedAt', 'description']

    /** Mark each name and record each read to check that inclusion runs the override once per person. */
    override async get(c: RequestContext, id: string) {
      const person = await super.get(c, id)

      reads.push(id)

      return { ...person, name: `${person.name}!` }
    }
  }
  const people = new Collection({
    name: 'people',
    schema: NamedResource,
    controller: PersonController,
  })
  const shifts = new Collection({
    name: 'shifts',
    schema: Resource.extend({ staffId: z.uuid(), leadId: z.uuid() }),
    references: { staffId: people, leadId: people },
  })

  app.register(people)
  app.register(shifts)
  onTestFinished(async () => {
    await app.close()
    await store.close()
  })
  await app.open()
  const alice = crypto.randomUUID()
  const bob = crypto.randomUUID()
  const records = getScopedOperations({ solo: true })

  await records.create('people', { id: alice, name: 'Alice' })
  await records.create('people', { id: bob, name: 'Bob' })
  const first = await create(app, '/shifts', { staffId: alice, leadId: bob })
  const second = await create(app, '/shifts', { staffId: bob, leadId: bob })
  const response = await app.request('/shifts?include=staff,lead&fields[staff]=name&fields[lead]=')

  expect(response.status).toBe(200)
  expect(ListResponse.parse(await response.json()).data).toEqual([
    { ...first, staff: { name: 'Alice!' }, lead: {} },
    { ...second, staff: { name: 'Bob!' }, lead: {} },
  ])
  expect(calls).toEqual(['people:2'])
  expect(reads.sort()).toEqual([alice, bob].sort())
})

test('nested targets use their own ancestor path and the caller credentials in application middleware', async () => {
  const app = new FineServer()
  const salons = new Collection({ name: 'salons', schema: NamedResource, path: '/sites' })
  const teams = new Collection({ name: 'teams', schema: NamedResource, parent: salons })
  const reads: ParentIds[] = []

  class StaffController extends Controller<NamedResourceModel> {
    /** Capture the forwarded ancestry so the test can distinguish target IDs from source parameters. */
    override async get(c: RequestContext, id: string, parents: ParentIds = {}) {
      if (c.req.header('omit-parents')) return super.get(c, id)
      if (c.req.header('change-ancestor')) return super.get(c, id, { ...parents, salonId: crypto.randomUUID() })
      reads.push(parents)

      return super.get(c, id, { ...parents })
    }
  }
  const staff = new Collection({ name: 'staff', schema: NamedResource, parent: teams, controller: StaffController })
  const visits = new Collection({ name: 'visits', schema: Booking, references: { stylistId: staff } })
  let expected = ''

  app.use(`${staff.path}/:id`, async (c, next) => {
    if (
      c.req.path !== expected ||
      c.req.header('authorization') !== 'Bearer allowed' ||
      c.req.header('if-none-match') ||
      c.req.param('id') !== expected.split('/').at(-1)
    )
      return c.body(null, 403)

    return next()
  })

  for (const collection of [staff, visits, teams, salons]) app.register(collection)
  await open(app)
  const salon = await create(app, '/sites', { name: 'North' })
  const team = await create(app, `/sites/${salon.id}/teams`, { name: 'Day shift' })
  const path = `/sites/${salon.id}/teams/${team.id}/staff`
  const stylist = await create(app, path, { name: 'Sarah' })
  const visit = await create(app, '/visits', { stylistId: stylist.id })

  expected = `${path}/${stylist.id}`
  const headers = { authorization: 'Bearer allowed', 'if-none-match': 'etag' }
  const url = '/visits?include=stylist'

  expect((await app.request(url)).status).toBe(403)
  const response = await app.request(url, { headers })

  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ data: [{ ...visit, stylist }] })
  expect(reads).toEqual([{ salonId: String(salon.id), teamId: String(team.id) }])

  for (const header of ['omit-parents', 'change-ancestor']) {
    const denied = await app.request(url, { headers: { ...headers, [header]: 'yes' } })

    expect(denied.status).toBe(403)
  }
})

test('target middleware cannot observe a raw prefetched record or bypass the target handler', async () => {
  const app = new FineServer()
  const stylists = new Collection({ name: 'stylists', schema: Stylist })
  const bookings = new Collection({ name: 'bookings', schema: Booking, references: { stylistId: stylists } })
  let exposed = false

  app.use('/stylists/*', async (c, next) => {
    if (c.req.header('x-bypass')) return c.json({ data: { name: 'fake' } })
    await next()
    exposed = Object.hasOwn(c.var, 'included')
  })
  app.register(stylists)
  app.register(bookings)
  await open(app)
  const stylist = await create(app, '/stylists', { name: 'Sarah', password: 'private' })

  await create(app, '/bookings', { stylistId: stylist.id })
  const path = '/bookings?include=stylist'

  expect((await app.request(path)).status).toBe(200)
  expect(exposed).toBe(false)
  expect((await app.request(path, { headers: { 'x-bypass': 'yes' } })).status).toBe(403)
})

test('mounted applications deny inclusion without bypassing host middleware or blocking ordinary reads', async () => {
  const app = new FineServer()
  const staff = new Collection({ name: 'staff', schema: NamedResource })
  const bookings = new Collection({ name: 'bookings', schema: Booking, references: { stylistId: staff } })

  app.register(staff)
  app.register(bookings)
  await open(app)
  const stylist = await create(app, '/staff', { name: 'Sarah' })
  const booking = await create(app, '/bookings', { stylistId: stylist.id })

  // Mount at the root too. Identical paths can hide the fact that internal GETs skip the outer middleware.
  for (const prefix of ['/api', '']) {
    const host = new Hono()

    host.use(`${prefix}/staff/*`, async (c) => c.body(null, 403))
    host.route(prefix || '/', app)
    expect((await host.request(`${prefix}/staff/${stylist.id}`)).status).toBe(403)

    for (const path of [`${prefix}/bookings`, `${prefix}/bookings/${booking.id}`]) {
      expect((await host.request(path)).status).toBe(200)
      expect((await host.request(`${path}?include=stylist`)).status).toBe(403)
    }
  }
})

test('reusing parent options preserves the original route, inclusion name and deletion policy', async () => {
  const app = new FineServer()
  const sites = new Collection({ name: 'sites', schema: NamedResource, deletable: true })
  const teams = new Collection({ name: 'teams', schema: NamedResource })
  const parent = { collection: sites, as: 'location', onDelete: 'restrict' as const }
  const staff = new Collection({ name: 'staff', schema: NamedResource, parent })

  Object.assign(parent, { collection: teams, as: 'team', onDelete: 'cascade' })

  for (const collection of [sites, teams, staff]) app.register(collection)
  await open(app)
  const location = await create(app, '/sites', { name: 'North' })
  const path = `/sites/${location.id}`
  const member = await create(app, `${path}/staff`, { name: 'Sarah' })

  expect(await (await app.request(`${path}/staff/${member.id}?include=location`)).json()).toEqual({
    data: { ...member, location },
  })
  expect((await app.request(path, { method: 'DELETE' })).status).toBe(409)
})
