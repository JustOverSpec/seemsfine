import { z } from 'zod'

import { Controller } from 'seemsfine/controllers'

import { Booking } from '../models/booking.ts'

export class BookingController extends Controller<typeof Booking> {
  static readonly createInput = Booking.pick({ stylistId: true, serviceId: true, startsAt: true })
  static readonly updateInput = z.object({ status: z.literal('cancelled') })
  static readonly omit = ['reference']
}
