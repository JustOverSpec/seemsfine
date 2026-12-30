import { onTestFinished } from 'bun:test'

import { config, initializeConfig } from 'seemsfine/services'

import app from '../src/app.ts'

let active = false

/** Prepare the application for an isolated request test. */
export async function setup() {
  initializeConfig()
  if (config.sqlitePath !== ':memory:') throw new Error('Tests require FINE_SQLITE_PATH=:memory:')

  if (active) throw new Error('Run application tests serially and call setup() once per test')

  onTestFinished(async () => {
    await app.close()
    active = false
  })
  active = true
  await app.open()

  if (config.deploymentMode === 'SOLO') return { app, origin: 'http://localhost' }

  const domain = `blue.${config.deploymentDomain}`
  const response = await app.request(`http://deployment.${config.deploymentDomain}/tenants`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Blue', domain }),
  })

  if (response.status !== 201) throw new Error(`Could not register ${domain}: ${response.status}`)

  return { app, origin: `http://${domain}` }
}
