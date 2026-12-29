import { FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'
import { config } from 'seemsfine/services'

// Bind this demo to loopback because anyone who can reach the management routes can change tenant registrations.
// FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_DEPLOYMENT_MODE=MULTI bun examples/04-deployment-modes.ts
const app = new FineServer({ datastore: createSqliteDatastore(':memory:') })

app.get('/', (c) => c.text(`Hello ${c.var.tenant?.name ?? 'Solo'}!`))

await app.open()

if (config.deploymentMode === 'MULTI') {
  const base = config.deploymentDomain

  // Register through the deployment host first. Each tenant hostname resolves only after its registration.
  for (const name of ['Blue', 'Green']) {
    const domain = `${name.toLowerCase()}.${base}`
    const request = { method: 'POST', body: JSON.stringify({ name, domain }) }
    const response = await app.request(`http://deployment.${base}/tenants`, request)

    if (!response.ok) throw new Error(`Could not register ${domain}: ${response.status}`)
  }
}

export default app
