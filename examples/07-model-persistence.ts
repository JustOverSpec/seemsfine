import { Collection, FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'
import { JsonApiResponse } from 'seemsfine/models'

import { Order } from './06-data-models.ts'

// Local Solo demo only. Anyone who can reach this server can read and change every order.
// FINE_SERVER_LISTEN_IP=127.0.0.1 bun examples/07-model-persistence.ts
const app = new FineServer({ datastore: createSqliteDatastore(':memory:') })
const orders = new Collection({ name: 'orders', schema: Order })

app.register(orders, { authorize: () => true })
await app.open()

// In Multi, request a URL whose hostname your trusted domain resolver maps to the tenant.
if (import.meta.main) {
  const created = await app.request('/orders', {
    method: 'POST',
    body: JSON.stringify({ name: 'First order', reference: '  A123 ', total: 5 }),
  })
  const { data } = JsonApiResponse.extend({ data: Order }).parse(await created.json())
  const updated = await app.request(`/orders/${data.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity: 3 }),
  })

  console.log(await updated.json())
  console.log(`GET /orders/${data.id}`)
}

export default app
