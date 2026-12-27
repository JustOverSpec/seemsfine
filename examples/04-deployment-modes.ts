import { FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'
import { config } from 'seemsfine/services'

// FINE_DEPLOYMENT_MODE=MULTI bun examples/04-deployment-modes.ts
// Require the private setup object so only this demo's in-process requests can register tenants.
const setup = {}
const app = new FineServer({
  datastore: createSqliteDatastore(':memory:'),
  authorizeTenants: (c, action) => action === 'create' && c.env === setup,
})

app.get('/', (c) => c.text(`Hello ${c.var.tenant?.name ?? 'Solo'}!`))

await app.open()

if (config.deploymentMode === 'MULTI') {
  const base = config.deploymentDomain

  for (const name of ['Blue', 'Green']) {
    const domain = `${name.toLowerCase()}.${base}`
    const request = { method: 'POST', body: JSON.stringify({ name, domain }) }
    const response = await app.request(`http://deployment.${base}/tenants`, request, setup)

    if (!response.ok) throw new Error(`Could not register ${domain}: ${response.status}`)
  }
}

export default app
