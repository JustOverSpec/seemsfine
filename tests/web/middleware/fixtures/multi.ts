import assert from 'node:assert/strict'
import { Hono } from 'hono'

import type { ServerEnv } from '#middleware'
import { createSqliteDatastore } from '#datastores'
import { TenantResource } from '#models'
import { ConnectionError, FineServer } from '#server'
import { ResourceResponse } from '#web'

const app = new FineServer({ strict: false })

app.use(async (c, next) => {
  await next()
  c.header('tenant-name', c.var.tenant?.name ?? 'missing')
})
app.get('/record', (c) => c.json(c.var.tenant))

const child = new Hono<ServerEnv>()
const ready = Promise.withResolvers<void>()

child.post('/record', async (c) => {
  // Hold Blue until Green enters the same route to expose any tenant state shared between requests.
  if (c.var.tenant?.domain === 'blue.test.example') await ready.promise
  else ready.resolve()

  return c.json(c.var.tenant)
})
app.route('/child', child)

await app.open()

/** Register through the deployment API so requests must resolve the persisted tenant. */
async function register(name: string) {
  const result = await app.request('https://deployment.test.example/tenants', {
    method: 'POST',
    body: JSON.stringify({ name, domain: `${name.toLowerCase()}.test.example` }),
  })

  assert.equal(result.status, 201)

  return ResourceResponse.extend({ data: TenantResource }).parse(await result.json()).data
}

const blue = await register('Blue')
const green = await register('Green')
const response = await app.request('https://BLUE.test.example:3000/record/?domain=green.test.example', {
  headers: { 'X-Forwarded-Host': green.domain },
})

assert.equal(response.headers.get('tenant-name'), 'Blue')
assert.deepEqual(await response.json(), blue)

/** Send a private query to verify that unserved hosts bypass application middleware and omit it from errors. */
async function assertUnserved(hostname: string) {
  const result = await app.request(`https://${hostname}/record?private=value`)

  assert.equal(result.status, 404)
  assert.equal(result.headers.get('tenant-name'), null)
  assert.deepEqual(await result.json(), {
    errors: [{ status: 404, title: 'Not Found', detail: 'GET /record not found' }],
  })
}

for (const host of [
  'unknown.test.example',
  'test.example',
  'docs.test.example',
  'deployment.test.example',
  'nested.blue.test.example',
  'outside.example',
  'bad_label.test.example',
]) {
  await assertUnserved(host)
}

const overlapping = await Promise.all(
  [blue, green].map(async ({ domain }) => {
    const result = await app.request(`https://${domain}/child/record`, {
      method: 'POST',
      body: JSON.stringify({ domain: 'wrong.test.example' }),
    })

    return result.json()
  }),
)

assert.deepEqual(overlapping, [blue, green])
assert.equal((await app.request('https://green.test.example/tenant', { method: 'DELETE' })).status, 204)
await assertUnserved(green.domain)

const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch })

try {
  const url = new URL('/record', server.url)
  const headers = { Host: 'BLUE.TEST.EXAMPLE:3000', 'X-Forwarded-Host': green.domain }

  assert.deepEqual(await (await fetch(url, { headers })).json(), blue)
  assert.equal((await fetch(url, { headers: { Host: 'bad:port' } })).status, 400)
} finally {
  await server.stop(true)
  await app.close()
}

for (const [error, status] of [
  [new ConnectionError(500, 'secret'), 503],
  [new Error('secret'), 500],
] as const) {
  const datastore = createSqliteDatastore(':memory:')
  const failing = new FineServer({
    datastore: {
      ...datastore,
      /** Override only the registry lookup so the error reaches request handling after startup. */
      getScopedOperations(owner) {
        return {
          ...datastore.getScopedOperations(owner),
          /** Throw a private error to check the HTTP status and ensure the response hides its details. */
          async list() {
            throw error
          },
        }
      },
    },
  })

  await failing.open()
  const result = await failing.request('https://blue.test.example/', { headers: { 'X-Request-Id': 'lookup' } })

  assert.equal(result.status, status)
  assert.equal(result.headers.get('X-Request-Id'), 'lookup')
  assert.doesNotMatch(await result.text(), /secret/)
  await failing.close()
  await datastore.close()
}

const { default: example } = await import('../../../../examples/04-deployment-modes.ts')
const database = example.datastore

assert.equal(await (await example.request('https://blue.test.example/')).text(), 'Hello Blue!')
assert.equal(await (await example.request('https://green.test.example/')).text(), 'Hello Green!')
assert.equal((await example.request('https://unknown.test.example/')).status, 404)
const registration = await example.request('https://deployment.test.example/tenants', {
  method: 'POST',
  body: JSON.stringify({ name: 'Third', domain: 'third.test.example' }),
})

assert.equal(registration.status, 201)
assert.equal(await (await example.request('https://third.test.example/')).text(), 'Hello Third!')
await example.close()
await database.close()
