import { Collection } from 'seemsfine'

import { BookingController } from '../controllers/booking.ts'
import { Booking } from '../models/booking.ts'
import { services } from './services.ts'
import { stylists } from './stylists.ts'

export const bookings = new Collection({
  name: 'bookings',
  schema: Booking,
  controller: BookingController,
  references: { stylistId: stylists, serviceId: services },
})
