import assert from 'node:assert/strict'

import type { RequestContext } from 'seemsfine'
import type { ParentIds } from 'seemsfine/controllers'
import { Collection, FineServer, InputValidationError } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { NamedResource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

class ProjectController extends Controller<typeof NamedResource> {
  // Archived projects are immutable. Read within the same scope before allowing a change.
  override async update(c: RequestContext, id: string, input: unknown, parents: ParentIds = {}) {
    const project = await super.get(c, id, parents)

    if (!project.enabled) throw new InputValidationError(422, 'Archived project')

    return super.update(c, id, input, parents)
  }
}

process.env.FINE_DEPLOYMENT_MODE = 'SOLO'
process.env.FINE_SQLITE_PATH = ':memory:'

const app = new FineServer()

app.register(new Collection({ name: 'projects', schema: NamedResource, controller: ProjectController }))
await app.open()

try {
  const created = await app.request('/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'Atlas', enabled: false }),
  })
  const { data } = ResourceResponse.parse(await created.json())
  const path = `/projects/${data.id}`
  const rejected = await app.request(path, { method: 'PATCH', body: JSON.stringify({ name: 'Polaris' }) })

  assert.equal(rejected.status, 422)
  assert.match(await rejected.text(), /Archived project/)
  assert.equal(ResourceResponse.parse(await (await app.request(path)).json()).data.name, 'Atlas')
} finally {
  await app.close()
}
