import assert from 'node:assert/strict'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Resource } from 'seemsfine/models'

process.env.FINE_DEPLOYMENT_MODE = 'SOLO'
process.env.FINE_SQLITE_PATH = ':memory:'

const app = new FineServer()
const Booking = Resource.extend({
  startsAt: z.iso.datetime({ precision: 0 }),
})
const bookings = new Collection({ name: 'bookings', schema: Booking })

app.register(bookings, { mcpOperations: ['list', 'get'] })

// A single chair uses fixed slots, so only bookings at the exact start time matter.
app.action({
  name: 'find_availability',
  method: 'GET',
  path: '/availability',
  input: z
    .object({
      startsAt: Booking.shape.startsAt,
    })
    .describe('Check whether the salon has a free slot at this UTC start time.'),
  output: z.object({
    available: z.boolean(),
  }),
  handler: async (c, input) => {
    const { total } = await bookings.controller.list(c, {
      filters: [{ field: 'startsAt', value: input.startsAt }],
    })

    return { available: total === 0 }
  },
})

await app.open()

try {
  const startsAt = '2030-01-07T10:00:00Z'
  const path = `/availability?startsAt=${startsAt}`

  assert.deepEqual(await (await app.request(path)).json(), { data: { available: true } })
  assert.equal((await app.request('/bookings', { method: 'POST', body: JSON.stringify({ startsAt }) })).status, 201)
  assert.deepEqual(await (await app.request(path)).json(), { data: { available: false } })
} finally {
  await app.close()
}
