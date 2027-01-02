import assert from 'node:assert/strict'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'
import { createOpenApi } from 'seemsfine/web'

const app = new FineServer()

app.register(new Collection({ name: 'projects', schema: NamedResource }))

// Describe registered routes offline, before opening storage or listening.
const document = createOpenApi(await app.describe(), { title: 'Projects', version: '1.0.0' })

assert.equal(document.openapi, '3.1.0')
assert.ok(document.paths['/projects'] && 'post' in document.paths['/projects'])
console.log(JSON.stringify(document, null, 2))
