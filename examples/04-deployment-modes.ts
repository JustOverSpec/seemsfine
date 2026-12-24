import { FineServer } from 'seemsfine'
import { getConfig } from 'seemsfine/services'

// Set FINE_DEPLOYMENT_MODE=MULTI to try blue.seemsfine.localhost and green.seemsfine.localhost.
const domains = new Map(
  ['Blue', 'Green'].map((name) => {
    const hostname = `${name.toLowerCase()}.${getConfig().deploymentDomain}`

    return [hostname, { hostname, name }]
  }),
)
const app = new FineServer({ resolveDomain: (hostname) => domains.get(hostname) })

app.get('/', (c) => c.text(`Hello ${c.get('domain')?.name ?? 'Solo'}!`))

await app.open()

export default app
