import assert from 'node:assert/strict'
import { Hono } from 'hono'

import { ConfigurationError, ConnectionError, FineServer } from '#seemsfine'

await assert.rejects(new FineServer().open(), { name: ConfigurationError.name, message: /resolveDomain/ })

const blue = { hostname: 'blue.test.example', plan: 'basic' }
const green = { hostname: 'green.test.example', plan: 'premium' }
const domains = new Map([blue, green].map((record) => [record.hostname, record]))
const lookups: string[] = []
const app = new FineServer({
  strict: false,
  resolveDomain: async (hostname) => {
    lookups.push(hostname)

    return domains.get(hostname)
  },
})

app.use(async (c, next) => {
  c.header('plan', c.get('domain')?.plan ?? 'missing')
  await next()
})
app.get('/record', (c) => c.json(c.get('domain')))

const child = new Hono<{ Variables: { domain: typeof blue | undefined } }>()
const ready = Promise.withResolvers<void>()

child.post('/record', async (c) => {
  if (c.var.domain?.hostname === blue.hostname) await ready.promise
  else ready.resolve()

  return c.json(c.get('domain'))
})
app.route('/child', child)

const restricted = new FineServer({ resolveDomain: () => undefined })

restricted.get('/', (c) => c.text('restricted'))
app.route('/restricted', restricted)

await Promise.all([app.open(), restricted.open()])

const response = await app.request('https://BLUE.test.example:3000/record/?domain=green.test.example', {
  headers: { 'X-Forwarded-Host': green.hostname },
})

assert.equal(response.headers.get('plan'), 'basic')
assert.deepEqual(await response.json(), blue)
assert.deepEqual(lookups, [blue.hostname])

/** Unserved domains must not reach application middleware or expose the query string. */
async function assertUnserved(hostname: string) {
  const result = await app.request(`https://${hostname}/record?private=value`)

  assert.equal(result.status, 404)
  assert.equal(result.headers.get('plan'), null)
  assert.deepEqual(await result.json(), {
    errors: [{ status: 404, title: 'Not Found', detail: 'GET /record not found' }],
  })
}

await assertUnserved('unknown.test.example')
domains.set('wrong.test.example', blue)
await assertUnserved('wrong.test.example')

lookups.length = 0

for (const host of [
  'test.example',
  'docs.test.example',
  'deployment.test.example',
  'nested.blue.test.example',
  'outside.example',
  'bad_label.test.example',
]) {
  await assertUnserved(host)
}
assert.deepEqual(lookups, [])

const overlapping = await Promise.all(
  [blue, green].map(async ({ hostname }) => {
    const result = await app.request(`https://${hostname}/child/record`, {
      method: 'POST',
      body: JSON.stringify({ domain: 'wrong.test.example' }),
    })

    return result.json()
  }),
)

assert.deepEqual(overlapping, [blue, green])
assert.deepEqual(lookups, [blue.hostname, green.hostname])
// An outer registration must not bypass a routed server's own registry.
assert.equal((await app.request('https://blue.test.example/restricted/')).status, 404)
// A routed server can resolve a different record shape for the same hostname.
const outer = new FineServer({ resolveDomain: () => blue })
const inner = new FineServer({ resolveDomain: (hostname) => ({ hostname, region: 'west' }) })

outer.use(async (c, next) => {
  await next()
  c.header('plan', c.var.domain?.plan ?? 'missing')
})
inner.get('/', (c) => c.text(c.var.domain?.region ?? 'missing'))
outer.route('/inner', inner)

await Promise.all([outer.open(), inner.open()])

const nested = await outer.request('https://blue.test.example/inner')

assert.equal(await nested.text(), 'west')
assert.equal(nested.headers.get('plan'), 'basic')

domains.delete(green.hostname)
await assertUnserved(green.hostname)

for (const [error, status] of [
  [new ConnectionError(500, 'secret'), 503],
  [new Error('secret'), 500],
] as const) {
  const failing = new FineServer({
    resolveDomain: async () => {
      throw error
    },
  })

  await failing.open()
  const result = await failing.request('https://blue.test.example/', { headers: { 'X-Request-Id': 'lookup' } })

  assert.equal(result.status, status)
  assert.equal(result.headers.get('X-Request-Id'), 'lookup')
  assert.doesNotMatch(await result.text(), /secret/)
}

const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch })

try {
  const url = new URL('/record', server.url)
  const headers = { Host: 'BLUE.TEST.EXAMPLE:3000', 'X-Forwarded-Host': green.hostname }

  assert.deepEqual(await (await fetch(url, { headers })).json(), blue)
  assert.equal((await fetch(url, { headers: { Host: 'bad:port' } })).status, 400)
} finally {
  await server.stop(true)
}

const { default: example } = await import('../../../examples/04-deployment-modes.ts')

assert.equal(await (await example.request('https://blue.test.example/')).text(), 'Hello Blue!')
assert.equal(await (await example.request('https://green.test.example/')).text(), 'Hello Green!')
assert.equal((await example.request('https://unknown.test.example/')).status, 404)
