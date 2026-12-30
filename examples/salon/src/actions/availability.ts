import { z } from 'zod'

import type { Action } from 'seemsfine'

import { bookings } from '../collections/bookings.ts'
import { stylists } from '../collections/stylists.ts'
import { Booking } from '../models/booking.ts'

const input = Booking.pick({ stylistId: true, startsAt: true })
const output = z.object({
  available: z.boolean(),
})

export const availability: Action<typeof input.shape, typeof output> = {
  name: 'availability',
  method: 'GET',
  path: '/availability',
  input,
  output,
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
}
