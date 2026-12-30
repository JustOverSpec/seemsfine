import { test } from 'bun:test'
import assert from 'node:assert/strict'
import { z } from 'zod'

import { config } from 'seemsfine/services'
import { ResourceResponse } from 'seemsfine/web'

import { setup } from '../setup.ts'

type Salon = Awaited<ReturnType<typeof setup>>

const Saved = ResourceResponse.extend({
  data: z.looseObject({ id: z.uuid() }),
})

/** Send writes through registered routes and check the status before using a record. */
async function write(salon: Salon, path: string, body: object, method: string, status: number) {
  const response = await salon.app.request(salon.origin + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json()

  assert.equal(response.status, status, JSON.stringify(result))

  return result
}

/** Preserve all returned fields so leaked private data fails the assertions. */
async function save(salon: Salon, path: string, body: object, method = 'POST') {
  const result = await write(salon, path, body, method, method === 'POST' ? 201 : 200)

  return Saved.parse(result).data
}

test.serial('salons manage stylists and services', async () => {
  const salon = await setup()

  for (const path of ['/stylists', '/services']) {
    const { id } = await save(salon, path, { name: 'Sample' })
    const updated = await save(salon, `${path}/${id}`, { name: 'Updated' }, 'PATCH')

    assert.equal(updated.name, 'Updated')
  }
})

const startsAt = '2030-01-07T10:00:00Z'

/** Use real IDs so requests exercise link checks in the chosen salon. */
async function slot(salon: Salon) {
  const stylist = await save(salon, '/stylists', { name: 'Stylist' })
  const service = await save(salon, '/services', { name: 'Cut' })

  return { stylistId: stylist.id, serviceId: service.id, startsAt }
}

/** Check successful reads before inspecting the returned data. */
async function read(salon: Salon, path: string) {
  const response = await salon.app.request(salon.origin + path)

  assert.equal(response.status, 200, path)

  return z.object({ data: z.json() }).parse(await response.json()).data
}

test.serial.if(process.env.FINE_DEPLOYMENT_MODE === 'MULTI')(
  'salons can only read and cancel their own bookings',
  async () => {
    const blue = await setup()
    const domain = `green.${config.deploymentDomain}`
    const green = { app: blue.app, origin: `http://${domain}` }
    const deployment = { app: blue.app, origin: `http://deployment.${config.deploymentDomain}` }

    await save(deployment, '/tenants', { name: 'Green', domain })
    const first = await save(blue, '/bookings', await slot(blue))
    const secondSlot = await slot(green)
    const second = await save(green, '/bookings', secondSlot)
    const path = `/bookings/${first.id}`

    await write(green, '/bookings', { ...secondSlot, stylistId: first.stylistId }, 'POST', 404)
    await write(
      green,
      '/bookings',
      { ...secondSlot, serviceId: first.serviceId, startsAt: '2030-01-07T11:00:00Z' },
      'POST',
      404,
    )
    const query = `/availability?stylistId=${first.stylistId}&startsAt=${startsAt}`

    assert.deepEqual(await read(blue, query), { available: false })
    assert.equal((await green.app.request(green.origin + query)).status, 404)
    assert.equal(first.status, 'booked')
    assert.deepEqual(await read(blue, '/bookings'), [first])
    assert.deepEqual(await read(green, '/bookings'), [second])
    assert.equal((await green.app.request(green.origin + path)).status, 404)
    await write(green, path, { status: 'cancelled' }, 'PATCH', 404)
    assert.deepEqual(await read(blue, path), first)
  },
)

test.serial('internal references stay private and server controlled', async () => {
  const salon = await setup()
  const input = await slot(salon)
  const booking = await save(salon, '/bookings', input)
  const path = `/bookings/${booking.id}`
  const reference = crypto.randomUUID()

  assert.equal('reference' in booking, false)
  assert.equal((await salon.app.request(`${salon.origin}/bookings?fields=reference`)).status, 422)
  await write(salon, path, { reference }, 'PATCH', 422)
  assert.deepEqual(await read(salon, path), booking)
  await write(salon, '/bookings', { ...input, startsAt: '2030-01-07T11:00:00Z', reference }, 'POST', 422)
  assert.deepEqual(await read(salon, '/bookings'), [booking])
})

/** Ask for one stylist's availability without receiving a booking record. */
async function available(salon: Salon, stylistId: string, time = startsAt) {
  return read(salon, `/availability?stylistId=${stylistId}&startsAt=${time}`)
}

test.serial('booking reserves only the chosen stylist and hour', async () => {
  const salon = await setup()
  const input = await slot(salon)
  const other = await save(salon, '/stylists', { name: 'Other' })

  assert.deepEqual(await available(salon, input.stylistId), { available: true })
  await save(salon, '/bookings', input)
  assert.deepEqual(await available(salon, input.stylistId), { available: false })
  assert.deepEqual(await available(salon, other.id), { available: true })
  await save(salon, `/stylists/${other.id}`, { enabled: false }, 'PATCH')
  assert.deepEqual(await available(salon, other.id), { available: false })
  assert.deepEqual(await available(salon, input.stylistId, '2030-01-07T11:00:00Z'), { available: true })
})

test.serial('changing service cannot double book a stylist', async () => {
  const salon = await setup()
  const input = await slot(salon)
  const first = await save(salon, '/bookings', input)
  const other = await save(salon, '/services', { name: 'Colour' })

  await write(salon, '/bookings', { ...input, serviceId: other.id }, 'POST', 409)
  assert.deepEqual(await read(salon, '/bookings'), [first])
})

test.serial('cancellation preserves history and frees the slot', async () => {
  const salon = await setup()
  const input = await slot(salon)
  const first = await save(salon, '/bookings', input)
  const cancelled = await save(salon, `/bookings/${first.id}`, { status: 'cancelled' }, 'PATCH')

  assert.equal(cancelled.status, 'cancelled')
  assert.deepEqual(await available(salon, input.stylistId), { available: true })
  const next = await save(salon, '/bookings', input)

  assert.notEqual(next.id, first.id)
  assert.equal(next.status, 'booked')
  assert.deepEqual(await read(salon, '/bookings?sort=status'), [next, cancelled])
})

test.serial('customers may only book and then cancel', async () => {
  const salon = await setup()
  const input = await slot(salon)

  await write(salon, '/bookings', { ...input, enabled: false }, 'POST', 422)
  assert.deepEqual(await read(salon, '/bookings?filter[enabled]=false'), [])
  await write(salon, '/bookings', { ...input, status: 'cancelled' }, 'POST', 422)
  assert.deepEqual(await read(salon, '/bookings'), [])
  const first = await save(salon, '/bookings', input)
  const path = `/bookings/${first.id}`
  const cancelled = await save(salon, path, { status: 'cancelled' }, 'PATCH')

  await write(salon, path, { status: 'booked' }, 'PATCH', 422)
  assert.deepEqual(await read(salon, path), cancelled)
})

test.serial('availability and booking accept only UTC hours', async () => {
  const salon = await setup()
  const input = await slot(salon)

  for (const time of ['2030-01-07T10:30:00Z', '2030-01-07T10:00:00.000Z', '2030-01-07T11:00:00+01:00']) {
    const query = new URLSearchParams({ stylistId: input.stylistId, startsAt: time })

    assert.equal((await salon.app.request(`${salon.origin}/availability?${query}`)).status, 422)
    await write(salon, '/bookings', { ...input, startsAt: time }, 'POST', 422)
  }
  assert.deepEqual(await read(salon, '/bookings'), [])
})
