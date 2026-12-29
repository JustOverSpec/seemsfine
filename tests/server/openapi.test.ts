import { expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { z } from 'zod'

import { Collection, ConnectionError, FineServer } from 'seemsfine'
import * as datastores from 'seemsfine/datastores'
import { NamedResource } from 'seemsfine/models'
import { ResponseLinks } from 'seemsfine/web'

import { runScript } from '../run-script.ts'

test('Solo publishes every registered collection by default', async () => {
  const app = new FineServer()

  app.register(new Collection({ name: 'orders', schema: NamedResource }))
  app.register(new Collection({ name: 'items', schema: NamedResource }))
  await app.open()
  try {
    const get = await app.request('/openapi.json')

    expect(get.status).toBe(200)
    expect(get.headers.get('cache-control')).toBe('private, no-cache')
    const document = await get.json()

    expect(document).toHaveProperty('paths./orders')
    expect(document).toHaveProperty('paths./items')
    const head = await app.request('/openapi.json', { method: 'HEAD' })

    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    expect((await app.request('/orders')).status).toBe(200)
  } finally {
    await app.close()
  }
})

test('Solo serves prepared GET and HEAD documents before application middleware', async () => {
  const app = new FineServer()
  const url = 'http://salon.localhost:4200/openapi.json'

  app.register(new Collection({ name: 'orders', schema: NamedResource }))
  app.use(async (c) => c.text('Application route'))
  expect((await app.request(url)).status).toBe(503)
  await app.open()
  try {
    // Change an annotation after startup to catch requests that rebuild schemas when the host changes.
    z.globalRegistry.add(ResponseLinks, { description: 'Changed after opening' })
    const get = await app.request(url)

    expect(get.status).toBe(200)
    expect(get.headers.get('cache-control')).toBe('private, no-cache')
    expect(get.headers.get('content-type')).toContain('application/json')
    const bytes = await get.bytes()
    const tag = `"${createHash('sha256').update(bytes).digest('hex')}"`

    expect(get.headers.get('etag')).toBe(tag)
    expect(JSON.parse(new TextDecoder().decode(bytes))).toMatchObject({
      openapi: expect.stringMatching(/^3\.1\./),
      paths: { '/orders': { servers: [{ url: 'http://salon.localhost:4200' }] } },
    })
    const other = await app.request('https://other.example/openapi.json')
    const document = await other.json()

    expect(other.headers.get('etag')).not.toBe(tag)

    expect(document).toMatchObject({ paths: { '/orders': { servers: [{ url: 'https://other.example' }] } } })
    expect(document).not.toHaveProperty('components.schemas.links.description', 'Changed after opening')
    const head = await app.request(url, { method: 'HEAD' })

    expect(head.status).toBe(200)
    expect(head.headers.get('etag')).toBe(tag)
    expect(head.headers.get('cache-control')).toBe('private, no-cache')
    expect(await head.text()).toBe('')
    expect(await (await app.request(url, { method: 'POST' })).text()).toBe('Application route')

    await app.close()
    await app.open()
    const reopened = await app.request(url)

    expect(await reopened.json()).toHaveProperty('components.schemas.links.description', 'Changed after opening')
    expect(reopened.headers.get('etag')).not.toBe(tag)
  } finally {
    z.globalRegistry.remove(ResponseLinks)
    await app.close()
  }
})

test('OpenAPI revalidation returns an empty 304 only for matching validators', async () => {
  const app = new FineServer()
  const url = '/openapi.json'

  await app.open()
  try {
    const get = await app.request(url)
    const body = await get.text()
    const tag = get.headers.get('etag') ?? ''

    for (const method of ['GET', 'HEAD']) {
      for (const validator of [tag, `W/${tag}`, `"old", W/${tag}, "other"`, '*']) {
        const result = await app.request(url, { method, headers: { 'If-None-Match': validator } })

        expect(result.status).toBe(304)
        expect(result.headers.get('etag')).toBe(tag)
        expect(result.headers.get('cache-control')).toBe('private, no-cache')
        expect(await result.text()).toBe('')
      }
      const stale = await app.request(url, { method, headers: { 'If-None-Match': '"old"' } })

      expect(stale.status).toBe(200)
      expect(stale.headers.get('etag')).toBe(tag)
      expect(stale.headers.get('cache-control')).toBe('private, no-cache')
      expect(await stale.text()).toBe(method === 'GET' ? body : '')
    }
  } finally {
    await app.close()
  }
})

test('Multi reserves documentation for its docs host and leaves application and management routes isolated', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { FineServer } from 'seemsfine'
    const docs = 'https://docs.shops.example:8443/openapi.json'
    const app = new FineServer()
    app.get('/openapi.json', c => c.text(c.var.tenant.name))
    await app.open()
    const registered = await app.request('https://deployment.shops.example/tenants', {
      method: 'POST', body: JSON.stringify({ name: 'Blue', domain: 'blue.shops.example' }),
    })
    assert.equal(registered.status, 201)
    for (const label of ['unknown', 'deployment']) {
      assert.equal((await app.request(docs.replace('docs.', label + '.'))).status, 404)
    }
    const custom = await app.request(docs.replace('docs.', 'blue.'), { headers: { 'If-None-Match': '*' } })
    assert.equal(custom.headers.get('etag'), null)
    assert.equal(await custom.text(), 'Blue')
    assert.equal((await app.request(docs, { method: 'POST' })).status, 404)
    assert.equal((await app.request(docs.replace('openapi.json', 'tenant'))).status, 404)
    const result = await app.request(docs)
    assert.equal(result.status, 200)
    const { paths } = await result.json()
    assert.equal(paths['/tenants'].servers[0].url, 'https://deployment.shops.example:8443')
    assert.equal(paths['/tenant'].servers[0].url, 'https://{tenant}.shops.example:8443')
    assert.equal((await app.request(docs, { method: 'HEAD' })).status, 200)
    await app.close()
  `,
    { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_DEPLOYMENT_DOMAIN: 'shops.example', FINE_SQLITE_PATH: ':memory:' },
  )
})

test('disabling OpenAPI skips generation while MCP stays available', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { z } from 'zod'
    import { FineServer } from 'seemsfine'
    import { ResponseLinks } from 'seemsfine/web'

    const app = new FineServer()
    app.get('/openapi.json', c => c.text('My own document'))
    z.globalRegistry.add(ResponseLinks, {
      get example() {
        throw new Error('Unexpected OpenAPI generation')
      },
    })
    await app.open()
    const custom = await app.request('/openapi.json', { headers: { 'If-None-Match': '*' } })
    assert.equal(custom.headers.get('etag'), null)
    assert.equal(await custom.text(), 'My own document')
    assert.equal((await app.request('/mcp', { headers: { Origin: 'null' } })).status, 403)
    await app.close()
    `,
    { FINE_OPENAPI_ENABLED: 'false', FINE_SQLITE_PATH: ':memory:' },
  )
})

test('OpenAPI generation fails before readiness and releases the owned connection', async () => {
  const datastore = datastores.createSqliteDatastore(':memory:')
  const opening = spyOn(datastores, 'openDatastore').mockResolvedValueOnce(datastore)
  const app = new FineServer()

  z.globalRegistry.add(ResponseLinks, {
    // Throw when the generator reads the example to verify that failed startup releases the database.
    get example() {
      throw new Error('Invalid pagination example')
    },
  })
  try {
    await expect(app.open()).rejects.toThrow('Invalid pagination example')
    await expect(datastore.ping()).rejects.toBeInstanceOf(ConnectionError)
    expect((await app.request('/openapi.json')).status).toBe(503)
  } finally {
    z.globalRegistry.remove(ResponseLinks)
    opening.mockRestore()
    await app.close()
    await datastore.close()
  }
})
