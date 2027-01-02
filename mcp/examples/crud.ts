import assert from 'node:assert/strict'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Resource } from 'seemsfine/models'
import { ListResponse, ResourceResponse } from 'seemsfine/web'

process.env.FINE_DEPLOYMENT_MODE = 'SOLO'
process.env.FINE_SQLITE_PATH = ':memory:'

const app = new FineServer()
const Project = Resource.extend({
  name: z
    .string()
    .min(1)
    .meta({ constraints: { unique: true } }),
})

app.register(new Collection({ name: 'projects', schema: Project, deletable: true }))
await app.open()

try {
  const created = await app.request('/projects', { method: 'POST', body: JSON.stringify({ name: 'Atlas' }) })

  assert.equal(created.status, 201)
  const duplicate = await app.request('/projects', { method: 'POST', body: JSON.stringify({ name: 'Atlas' }) })

  assert.equal(duplicate.status, 409)

  const { data } = ResourceResponse.extend({ data: Project }).parse(await created.json())
  const path = `/projects/${data.id}`
  const changed = await app.request(path, { method: 'PATCH', body: JSON.stringify({ name: 'Polaris' }) })
  const rejected = await app.request(path, { method: 'PATCH', body: JSON.stringify({ name: '' }) })

  assert.equal(changed.status, 200)
  assert.equal(ListResponse.parse(await (await app.request('/projects')).json()).data.length, 1)
  assert.equal(rejected.status, 422)
  assert.equal(ResourceResponse.parse(await (await app.request(path)).json()).data.name, 'Polaris')
  assert.equal((await app.request(path, { method: 'DELETE' })).status, 204)
  assert.equal((await app.request(path)).status, 404)
} finally {
  await app.close()
}
