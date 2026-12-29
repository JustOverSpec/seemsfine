import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'
import { Resource } from 'seemsfine/models'

// Keep this unauthenticated Solo example local.
// FINE_SERVER_LISTEN_IP=127.0.0.1 bun examples/09-actions.ts
const app = new FineServer({ datastore: createSqliteDatastore(':memory:') })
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

export default app
