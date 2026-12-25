import { afterEach, beforeEach, expect, test } from 'bun:test'

import { Collection, FineServer } from 'seemsfine'
import { JsonApiResponse, NamedResource } from 'seemsfine/models'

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

/** Return a record created through the public route. */
async function create(path: string, name: string) {
  const response = await app.request(path, { method: 'POST', body: JSON.stringify({ name }) })

  expect(response.status).toBe(201)

  return JsonApiResponse.parse(await response.json()).data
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

  await app.datastore.scope({ tenantId: 'other' }).create('locations', { id: foreign })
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
