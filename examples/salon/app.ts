import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { NamedResource, Resource } from 'seemsfine/models'

// Keep this unauthenticated example local, even with shared deployment settings.
process.env.FINE_SERVER_LISTEN_IP = '127.0.0.1'

const app = new FineServer()
const stylists = new Collection({ name: 'stylists', schema: NamedResource })
const services = new Collection({ name: 'services', schema: NamedResource })
const Booking = Resource.extend({
  stylistId: z.uuid(),
  serviceId: z.uuid(),
  // One-hour appointments start on the UTC hour so exact start times identify conflicts.
  startsAt: z.iso.datetime({ precision: 0 }).endsWith(':00:00Z'),
  status: z.enum(['booked', 'cancelled']).default('booked'),
  reference: z.uuid().default(() => crypto.randomUUID()),
}).meta({
  constraints: {
    compoundUnique: [{ fields: ['stylistId', 'startsAt'], where: { status: 'booked' } }],
  },
})

class BookingController extends Controller<typeof Booking> {
  static readonly createInput = Booking.pick({ stylistId: true, serviceId: true, startsAt: true })
  static readonly updateInput = z.object({ status: z.literal('cancelled') })
  static readonly omit = ['reference']
}

const bookings = new Collection({
  name: 'bookings',
  schema: Booking,
  controller: BookingController,
  references: { stylistId: stylists, serviceId: services },
})

app.register(stylists)
app.register(services)
app.register(bookings)

app.action({
  name: 'availability',
  method: 'GET',
  path: '/availability',
  input: Booking.pick({ stylistId: true, startsAt: true }),
  output: z.object({
    available: z.boolean(),
  }),
  handler: async (c, { stylistId, startsAt }) => {
    const stylist = await stylists.controller.get(c, stylistId)

    if (!stylist.enabled) return { available: false }

    const { total } = await bookings.controller.list(c, {
      filters: [
        { field: 'stylistId', value: stylistId },
        { field: 'startsAt', value: startsAt },
        { field: 'status', value: 'booked' },
      ],
    })

    return { available: total === 0 }
  },
})

await app.open()

export default app
