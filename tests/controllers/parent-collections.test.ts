import { afterEach, beforeEach, expect, test } from 'bun:test'

import type { ParentIds } from 'seemsfine/controllers'
import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

const locations = new Collection({ name: 'locations', schema: NamedResource })
const bookings = new Collection({ name: 'bookings', schema: NamedResource, parent: locations })
const notes = new Collection({ name: 'notes', schema: NamedResource, parent: bookings, parentIdField: 'slotId' })
const allow = { authorize: () => true }
let app: FineServer

beforeEach(async () => {
  app = new FineServer()
  app.register(locations, allow)
  app.register(bookings, allow)
  app.register(notes, allow)
  await app.open()
})

afterEach(async () => {
  await app.close()
})

/** Create records through the public route so nested paths use the IDs the server actually assigned. */
async function create(path: string, name: string) {
  const response = await app.request(path, { method: 'POST', body: JSON.stringify({ name }) })

  expect(response.status).toBe(201)

  return ResourceResponse.parse(await response.json()).data
}

test('nested creates take the parent ID exclusively from the path', async () => {
  const location = await create('/locations', 'North')
  const path = `/locations/${location.id}/bookings`
  const booking = await create(path, 'Haircut')

  expect(booking.locationId).toBe(location.id)
  const spoofed = await app.request(path, {
    method: 'POST',
    body: JSON.stringify({ name: 'Wash', locationId: crypto.randomUUID() }),
  })

  expect(spoofed.status).toBe(422)
})

test('nested creation checks that each ancestor belongs to the path', async () => {
  const north = await create('/locations', 'North')
  const south = await create('/locations', 'South')
  const booking = await create(`/locations/${north.id}/bookings`, 'Haircut')
  const path = `/locations/${south.id}/bookings/${booking.id}/notes`
  const wrongParent = await app.request(path, { method: 'POST', body: JSON.stringify({ name: 'Private' }) })

  expect(wrongParent.status).toBe(404)
  const note = await create(`/locations/${north.id}/bookings/${booking.id}/notes`, 'Private')

  expect(note.slotId).toBe(booking.id)
})

test('nested lists apply parent and client filters before counting and paging', async () => {
  const north = await create('/locations', 'North')
  const south = await create('/locations', 'South')
  const path = `/locations/${north.id}/bookings`
  const first = await create(path, 'Haircut')

  await create(path, 'Haircut')
  await create(path, 'Wash')
  await create(`/locations/${south.id}/bookings`, 'Haircut')
  const result = await app.request(`${path}?filter[name]=Haircut&page[size]=1`)

  expect(await result.json()).toMatchObject({
    data: [first],
    meta: { pagination: { totalItems: 2, totalPages: 2 } },
  })
  const conflicting = await app.request(`${path}?filter[locationId]=${south.id}`)

  expect(await conflicting.json()).toMatchObject({ data: [], meta: { pagination: { totalItems: 0 } } })
  const foreign = crypto.randomUUID()

  await app.datastore.getScopedOperations({ tenantId: 'other' }).create('locations', { id: foreign })
  expect((await app.request(`/locations/${foreign}/bookings`)).status).toBe(404)
})

test.each(['GET', 'PATCH', 'DELETE'])('%s hides a child reached through the wrong parent', async (method) => {
  const north = await create('/locations', 'North')
  const south = await create('/locations', 'South')
  const path = `/locations/${north.id}/bookings`
  const booking = await create(path, 'Haircut')
  const misplaced = await app.request(`/locations/${south.id}/bookings/${booking.id}`, {
    method,
    body: method === 'PATCH' ? JSON.stringify({ name: 'Wash' }) : undefined,
  })

  expect(misplaced.status).toBe(404)
  expect(await (await app.request(`${path}/${booking.id}`)).json()).toEqual({ data: booking })
})

test('PATCH cannot supply the parent field even when it matches the path', async () => {
  const location = await create('/locations', 'North')
  const path = `/locations/${location.id}/bookings`
  const booking = await create(path, 'Haircut')
  const item = `${path}/${booking.id}`
  const supplied = await app.request(item, { method: 'PATCH', body: JSON.stringify({ locationId: location.id }) })

  expect(supplied.status).toBe(422)
  const updated = await app.request(item, { method: 'PATCH', body: JSON.stringify({ name: 'Wash' }) })

  expect(await updated.json()).toMatchObject({ data: { locationId: location.id, name: 'Wash' } })
  expect((await app.request(item, { method: 'DELETE' })).status).toBe(204)
})

test('direct create uses the supplied parent even when the route names another one', async () => {
  app.post('/custom/:locationId/:target', async (c) => {
    const parents = { locationId: c.req.param('target') }

    return c.json(await bookings.controller.create(c, { name: 'Wash' }, parents))
  })
  const north = await create('/locations', 'North')
  const south = await create('/locations', 'South')
  const response = await app.request(`/custom/${north.id}/${south.id}`, { method: 'POST' })

  expect(await response.json()).toMatchObject({ locationId: south.id })
})

test('direct list requires every ancestor even when the route supplies the missing ID', async () => {
  app.get('/custom/:locationId/:slotId', async (c) => {
    const { locationId, slotId } = c.req.param()
    const parents: ParentIds = c.req.query('partial') ? { slotId } : { locationId, slotId }

    return c.json(await notes.controller.list(c, {}, parents))
  })
  const location = await create('/locations', 'North')
  const booking = await create(`/locations/${location.id}/bookings`, 'Haircut')
  const path = `/custom/${location.id}/${booking.id}`

  expect((await app.request(`${path}?partial=1`)).status).toBe(404)
  expect((await app.request(path)).status).toBe(200)
})

test('direct get uses explicit ancestry without a matching route and rejects an omitted parent', async () => {
  app.get('/custom/:site/:id', async (c) => {
    const { site, id } = c.req.param()

    return c.json(await bookings.controller.get(c, id, { locationId: site }))
  })
  app.get('/missing/:locationId/:id', async (c) => c.json(await bookings.controller.get(c, c.req.param('id'))))
  const location = await create('/locations', 'North')
  const booking = await create(`/locations/${location.id}/bookings`, 'Wash')
  const item = `${location.id}/${booking.id}`

  expect(await (await app.request(`/custom/${item}`)).json()).toEqual(booking)
  expect((await app.request(`/missing/${item}`)).status).toBe(404)
})

test('direct update only changes a record under its supplied parent', async () => {
  app.patch('/custom/:site/:id', async (c) => {
    const { site, id } = c.req.param()

    return c.json(await bookings.controller.update(c, id, { name: 'Wash' }, { locationId: site }))
  })
  const location = await create('/locations', 'North')
  const booking = await create(`/locations/${location.id}/bookings`, 'Haircut')
  const response = await app.request(`/custom/${location.id}/${booking.id}`, { method: 'PATCH' })

  expect(await response.json()).toMatchObject({ id: booking.id, name: 'Wash' })
})

test('direct delete rejects the wrong parent even when the route names the correct one', async () => {
  app.delete('/custom/:locationId/:target/:id', async (c) => {
    const { target, id } = c.req.param()

    await bookings.controller.delete(c, id, { locationId: target })

    return c.body(null, 204)
  })
  const north = await create('/locations', 'North')
  const south = await create('/locations', 'South')
  const path = `/locations/${north.id}/bookings`
  const booking = await create(path, 'Haircut')
  const response = await app.request(`/custom/${north.id}/${south.id}/${booking.id}`, { method: 'DELETE' })

  expect(response.status).toBe(404)
  expect(await (await app.request(`${path}/${booking.id}`)).json()).toEqual({ data: booking })
})
