import { config, initializeConfig } from 'seemsfine/services'

const args = Bun.argv.slice(2)
const [command, name, domain] = args
const create = command === 'create' && args.length === 3
const list = command === 'list' && args.length === 1

if (!create && !list) {
  console.error('Usage: bun run tenant:create <name> <domain> or bun run tenant:list')
  process.exit(1)
}

try {
  // Silence request logs before importing the app because registration can freeze the configuration.
  process.env.FINE_SERVER_LOG_LEVEL = 'silent'
  initializeConfig()
  if (config.deploymentMode !== 'MULTI') throw new Error('Tenant commands require FINE_DEPLOYMENT_MODE=MULTI')

  const { default: app } = await import('#app')
  const request = create ? { method: 'POST', body: JSON.stringify({ name, domain }) } : undefined
  let response: Response

  await app.open()
  try {
    response = await app.request(`http://deployment.${config.deploymentDomain}/tenants`, request)
  } finally {
    await app.close()
  }

  const json = JSON.stringify(await response.json(), null, 2)

  if (response.ok) {
    console.log(json)
  } else {
    console.error(json)
    process.exitCode = 1
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
