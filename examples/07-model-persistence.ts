import { FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'

import { Order } from './06-data-models.ts'

// Local Solo demo only. Anyone who can reach this server can read and change every order.
// FINE_SERVER_LISTEN_IP=127.0.0.1 bun examples/07-model-persistence.ts
const app = new FineServer({ datastore: createSqliteDatastore(':memory:') })
export const orders = app.resource('orders', Order, { authorize: () => true })

await app.open()

// In Multi, have resolveDomain return a trusted tenantId and use orders.forTenant(tenantId) in application code.
if (import.meta.main) {
  const order = await orders.create({ name: 'First order', reference: '  A123 ', total: 5 })

  console.log(await orders.update(order.id, { quantity: 3 }))
  console.log(`GET /orders/${order.id}`)
}

export default app
