import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'
import { ResourceResponse } from 'seemsfine/web'

const directory = mkdtempSync(join(tmpdir(), 'projects-'))

process.env.FINE_DEPLOYMENT_MODE = 'SOLO'
process.env.FINE_SQLITE_PATH = join(directory, 'projects.sqlite')

const app = new FineServer()

app.register(new Collection({ name: 'projects', schema: NamedResource }))

try {
  await app.open()

  const created = await app.request('/projects', { method: 'POST', body: JSON.stringify({ name: 'Atlas' }) })
  const { data } = ResourceResponse.parse(await created.json())

  // Reopen the file with a fresh server-owned connection to verify the write persisted.
  await app.close()
  await app.open()

  const read = await app.request(`/projects/${data.id}`)

  assert.deepEqual(ResourceResponse.parse(await read.json()).data, data)
} finally {
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
