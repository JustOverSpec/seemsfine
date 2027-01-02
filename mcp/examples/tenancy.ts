import assert from 'node:assert/strict'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

process.env.FINE_DEPLOYMENT_MODE = 'MULTI'
process.env.FINE_DEPLOYMENT_DOMAIN = 'example.com'
process.env.FINE_SQLITE_PATH = ':memory:'

const app = new FineServer()

app.register(new Collection({ name: 'projects', schema: NamedResource }))
await app.open()

try {
  for (const name of ['east', 'west']) {
    const registration = await app.request('http://deployment.example.com/tenants', {
      method: 'POST',
      body: JSON.stringify({ name, domain: `${name}.example.com` }),
    })

    assert.equal(registration.status, 201)
  }

  const created = await app.request('http://east.example.com/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'Atlas' }),
  })
  const { data } = ResourceResponse.parse(await created.json())

  // Hostnames select the owner. They do not authenticate callers.
  assert.equal((await app.request('http://west.example.com/projects')).status, 200)
  assert.equal((await app.request(`http://west.example.com/projects/${data.id}`)).status, 404)
  assert.equal((await app.request(`http://east.example.com/projects/${data.id}`)).status, 200)
} finally {
  await app.close()
}
