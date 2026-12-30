import { FineServer } from 'seemsfine'

import { availability } from './actions/availability.ts'
import { bookings } from './collections/bookings.ts'
import { services } from './collections/services.ts'
import { stylists } from './collections/stylists.ts'

const app = new FineServer()

app.register(stylists)
app.register(services)
app.register(bookings)
app.action(availability)

if (import.meta.main) await app.open()

export default app
