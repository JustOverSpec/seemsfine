import { z } from 'zod'

import { Resource } from 'seemsfine/models'

export const Booking = Resource.extend({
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

export type Booking = z.infer<typeof Booking> // Type of a validated booking record.
