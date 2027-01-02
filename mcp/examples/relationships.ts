import assert from 'node:assert/strict'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource, Resource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

process.env.FINE_DEPLOYMENT_MODE = 'SOLO'
process.env.FINE_SQLITE_PATH = ':memory:'

const app = new FineServer()
const shops = new Collection({ name: 'shops', schema: NamedResource })
const stylists = new Collection({ name: 'stylists', schema: NamedResource })
const Booking = Resource.extend({
  stylistId: z.uuid(),
})

app.register(shops)
app.register(stylists)
app.register(new Collection({ name: 'bookings', schema: Booking, parent: shops, references: { stylistId: stylists } }))
await app.open()

try {
  // Keep creation on the same HTTP path as application clients so link checks run.
  async function post(path: string, body: object) {
    const response = await app.request(path, { method: 'POST', body: JSON.stringify(body) })

    assert.equal(response.status, 201)

    return ResourceResponse.parse(await response.json()).data
  }

  const shop = await post('/shops', { name: 'Central' })
  const stylist = await post('/stylists', { name: 'Sam' })
  const path = `/shops/${shop.id}/bookings`
  const booking = await post(path, { stylistId: stylist.id })

  assert.equal(booking.shopId, shop.id)
  assert.equal(booking.stylistId, stylist.id)
  assert.equal(
    (await app.request(path, { method: 'POST', body: JSON.stringify({ stylistId: crypto.randomUUID() }) })).status,
    404,
  )
} finally {
  await app.close()
}
