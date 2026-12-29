import assert from 'node:assert/strict'
import { z } from 'zod'

import type { FineServer } from 'seemsfine'
import { ResourceResponse } from 'seemsfine/web'

const Saved = ResourceResponse.extend({
  data: z.looseObject({ id: z.uuid() }),
})

/** Send writes through registered routes and check the status before using a record. */
async function write(app: FineServer, path: string, body: object, method: string, status: number) {
  const response = await app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json()

  assert.equal(response.status, status, JSON.stringify(result))

  return result
}

/** Preserve all returned fields so leaked private data fails the assertions. */
async function save(app: FineServer, path: string, body: object, method = 'POST') {
  const result = await write(app, path, body, method, method === 'POST' ? 201 : 200)

  return Saved.parse(result).data
}

/** Both catalogues allow salons to rename their entries. */
export async function catalog(app: FineServer) {
  for (const path of ['/stylists', '/services']) {
    const { id } = await save(app, path, { name: 'Sample' })
    const updated = await save(app, `${path}/${id}`, { name: 'Updated' }, 'PATCH')

    assert.equal(updated.name, 'Updated')
  }
}

const startsAt = '2030-01-07T10:00:00Z'

/** Use real IDs so requests exercise link checks in the chosen salon. */
async function slot(app: FineServer, host = '') {
  const stylist = await save(app, `${host}/stylists`, { name: 'Stylist' })
  const service = await save(app, `${host}/services`, { name: 'Cut' })

  return { stylistId: stylist.id, serviceId: service.id, startsAt }
}

/** Check successful reads before inspecting the returned data. */
async function read(app: FineServer, path: string) {
  const response = await app.request(path)

  assert.equal(response.status, 200, path)

  return z.object({ data: z.json() }).parse(await response.json()).data
}

/** A working second salon cannot use a known booking ID from the first. */
export async function isolation(app: FineServer) {
  const north = 'http://north.example.com'
  const south = 'http://south.example.com'

  for (const host of [north, south]) {
    const domain = new URL(host).hostname

    await save(app, 'http://deployment.example.com/tenants', { name: domain, domain })
  }
  const first = await save(app, `${north}/bookings`, await slot(app, north))
  const secondSlot = await slot(app, south)
  const second = await save(app, `${south}/bookings`, secondSlot)
  const path = `/bookings/${first.id}`

  await write(app, `${south}/bookings`, { ...secondSlot, stylistId: first.stylistId }, 'POST', 404)
  await write(
    app,
    `${south}/bookings`,
    { ...secondSlot, serviceId: first.serviceId, startsAt: '2030-01-07T11:00:00Z' },
    'POST',
    404,
  )
  const query = `/availability?stylistId=${first.stylistId}&startsAt=${startsAt}`

  assert.deepEqual(await read(app, north + query), { available: false })
  assert.equal((await app.request(south + query)).status, 404)
  assert.equal(first.status, 'booked')
  assert.deepEqual(await read(app, `${north}/bookings`), [first])
  assert.deepEqual(await read(app, `${south}/bookings`), [second])
  assert.equal((await app.request(south + path)).status, 404)
  await write(app, south + path, { status: 'cancelled' }, 'PATCH', 404)
  assert.deepEqual(await read(app, north + path), first)
}

/** The reference is inaccessible even when the caller knows its field name. */
export async function privacy(app: FineServer) {
  const input = await slot(app)
  const booking = await save(app, '/bookings', input)
  const path = `/bookings/${booking.id}`
  const reference = crypto.randomUUID()

  assert.equal('reference' in booking, false)
  assert.equal((await app.request('/bookings?fields=reference')).status, 422)
  await write(app, path, { reference }, 'PATCH', 422)
  assert.deepEqual(await read(app, path), booking)
  await write(app, '/bookings', { ...input, startsAt: '2030-01-07T11:00:00Z', reference }, 'POST', 422)
  assert.deepEqual(await read(app, '/bookings'), [booking])
}

/** Ask for one stylist's availability without receiving a booking record. */
async function available(app: FineServer, stylistId: string, time = startsAt) {
  return read(app, `/availability?stylistId=${stylistId}&startsAt=${time}`)
}

/** A reservation changes only the chosen slot. */
export async function availability(app: FineServer) {
  const input = await slot(app)
  const other = await save(app, '/stylists', { name: 'Other' })

  assert.deepEqual(await available(app, input.stylistId), { available: true })
  await save(app, '/bookings', input)
  assert.deepEqual(await available(app, input.stylistId), { available: false })
  assert.deepEqual(await available(app, other.id), { available: true })
  await save(app, `/stylists/${other.id}`, { enabled: false }, 'PATCH')
  assert.deepEqual(await available(app, other.id), { available: false })
  assert.deepEqual(await available(app, input.stylistId, '2030-01-07T11:00:00Z'), { available: true })
}

/** A rejected second service must leave the original appointment intact. */
export async function conflict(app: FineServer) {
  const input = await slot(app)
  const first = await save(app, '/bookings', input)
  const other = await save(app, '/services', { name: 'Colour' })

  await write(app, '/bookings', { ...input, serviceId: other.id }, 'POST', 409)
  assert.deepEqual(await read(app, '/bookings'), [first])
}

/** Rebooking creates a new appointment alongside the cancellation. */
export async function cancel(app: FineServer) {
  const input = await slot(app)
  const first = await save(app, '/bookings', input)
  const cancelled = await save(app, `/bookings/${first.id}`, { status: 'cancelled' }, 'PATCH')

  assert.equal(cancelled.status, 'cancelled')
  assert.deepEqual(await available(app, input.stylistId), { available: true })
  const next = await save(app, '/bookings', input)

  assert.notEqual(next.id, first.id)
  assert.equal(next.status, 'booked')
  assert.deepEqual(await read(app, '/bookings?sort=status'), [next, cancelled])
}

/** Clients cannot bypass slot checks by hiding appointments or reopening history. */
export async function transitions(app: FineServer) {
  const input = await slot(app)

  await write(app, '/bookings', { ...input, enabled: false }, 'POST', 422)
  assert.deepEqual(await read(app, '/bookings?filter[enabled]=false'), [])
  await write(app, '/bookings', { ...input, status: 'cancelled' }, 'POST', 422)
  assert.deepEqual(await read(app, '/bookings'), [])
  const first = await save(app, '/bookings', input)
  const path = `/bookings/${first.id}`
  const cancelled = await save(app, path, { status: 'cancelled' }, 'PATCH')

  await write(app, path, { status: 'booked' }, 'PATCH', 422)
  assert.deepEqual(await read(app, path), cancelled)
}

/** Reject off-grid slots and alternate spellings of the same instant. */
export async function grid(app: FineServer) {
  const input = await slot(app)

  for (const time of ['2030-01-07T10:30:00Z', '2030-01-07T10:00:00.000Z', '2030-01-07T11:00:00+01:00']) {
    const query = new URLSearchParams({ stylistId: input.stylistId, startsAt: time })

    assert.equal((await app.request(`/availability?${query}`)).status, 422)
    await write(app, '/bookings', { ...input, startsAt: time }, 'POST', 422)
  }
  assert.deepEqual(await read(app, '/bookings'), [])
}

/** A local demo must not expose unauthenticated salon records to the network. */
export function local(app: FineServer) {
  assert.equal(app.hostname, '127.0.0.1')
}
