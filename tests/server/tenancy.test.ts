import type { z } from 'zod'
import { expect, test } from 'bun:test'

import type { TenantResourceModel } from 'seemsfine/models'
import { TenantResource } from 'seemsfine/models'

import { runScript } from '../run-script.ts'

test('tenant records retain named resource fields and require lowercase domains', () => {
  const tenant = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    name: 'Blue',
    description: 'A named tenant',
    domain: 'blue.seemsfine.localhost',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } satisfies z.input<TenantResourceModel>

  expect(TenantResource.parse(tenant)).toEqual({ ...tenant, enabled: true })
  const rejected = TenantResource.safeParse({ ...tenant, domain: 'BLUE.seemsfine.localhost' })

  expect(rejected.error?.issues).toMatchObject([{ message: 'Tenant domains must be lowercase.', path: ['domain'] }])
  expect(TenantResource.safeParse({ ...tenant, domain: 'not a host' }).success).toBe(false)
})

/** Run each Multi scenario in a fresh process so shared settings and tenant records cannot leak across tests. */
function runMulti(script: string) {
  runScript(
    `import assert from 'node:assert/strict'
    import { Collection, FineServer } from 'seemsfine'
    import { NamedResource } from 'seemsfine/models'
    const deployment = 'https://deployment.test.example'
    const blue = 'https://blue.test.example'
    const request = (method, body) => ({
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    const registration = request('POST', { name: 'Blue', domain: 'blue.test.example' })
    ${script}
    await app.close()`,
    { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_DEPLOYMENT_DOMAIN: 'test.example', FINE_SQLITE_PATH: ':memory:' },
  )
}

test('deployment management creates and lists tenants with the collection contract', () => {
  runMulti(`
    const app = new FineServer()
    await app.open()
    const created = await app.request(deployment + '/tenants', registration)
    assert.equal(created.status, 201)
    const { data } = await created.json()
    assert.equal(data.domain, 'blue.test.example')
    assert.equal((await app.request(deployment + '/tenants', registration)).status, 409)
    const list = await app.request(deployment + '/tenants?filter[name]=Blue&fields=name')
    assert.equal(list.status, 200)
    assert.deepEqual((await list.json()).data, [{ id: data.id, name: 'Blue' }])
  `)
})

test('only direct, nonreserved domains in this deployment can be registered', () => {
  runMulti(`
    const app = new FineServer()
    await app.open()
    for (const domain of ['docs.test.example', 'deployment.test.example', 'nested.blue.test.example',
      'test.example', 'blue.xtest.example', 'blue.test.example:3000']) {
      const response = await app.request(deployment + '/tenants', request('POST', {name: 'Blue', domain}))
      assert.equal(response.status, 422, domain)
    }
  `)
})

test('registration and renaming explain mixed-case domains without changing the registered hostname', () => {
  runMulti(`
    const app = new FineServer()
    await app.open()
    assert.equal((await app.request(deployment + '/tenants', registration)).status, 201)
    for (const [url, options] of [
      [deployment + '/tenants', request('POST', { name: 'Green', domain: 'Green.test.example' })],
      [deployment + '/tenants', request('POST', { name: 'Green', domain: 'green.Test.example' })],
      [blue + '/tenant', request('PATCH', { domain: 'Green.test.example' })],
    ]) {
      const response = await app.request(url, options)
      assert.equal(response.status, 422)
      const { errors: [error] } = await response.json()
      assert.equal(error.title, 'Tenant domains must be lowercase.')
      assert.deepEqual(error.detail.path, ['domain'])
    }
    assert.equal((await (await app.request(blue + '/tenant')).json()).data.domain, 'blue.test.example')
  `)
})

test('Multi supplies only a valid registered tenant to downstream routes', () => {
  runMulti(`
    const app = new FineServer()
    app.get('/current', c => c.json(c.var.tenant))
    await app.open()
    const {data} = await (await app.request(deployment + '/tenants', registration)).json()
    const response = await app.request('https://BLUE.test.example:3000/current', {
      headers: { 'X-Forwarded-Host': 'deployment.test.example' }
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), data)
    const registry = app.datastore.getScopedOperations({ deployment: true })
    await registry.create('tenants', { id: 'malformed', domain: 'bad.test.example' })
    for (const host of ['unknown.test.example', 'bad.test.example', 'deployment.test.example', 'docs.test.example']) {
      assert.equal((await app.request('https://' + host + '/current')).status, 404, host)
    }
  `)
})

test('the hostname selects the managed tenant through updates, renames and deletion', () => {
  runMulti(`
    const app = new FineServer()
    await app.open()
    const {data} = await (await app.request(deployment + '/tenants', registration)).json()
    const read = await app.request(blue + '/tenant?fields=name')
    assert.equal(read.status, 200)
    assert.deepEqual((await read.json()).data, {id: data.id, name: 'Blue'})
    const patch = body => app.request(blue + '/tenant', request('PATCH', body))
    assert.equal((await patch({id: crypto.randomUUID()})).status, 422)
    assert.equal((await patch({domain: 'docs.test.example'})).status, 422)
    const renamed = await patch({domain: 'green.test.example', enabled: false})
    assert.equal(renamed.status, 200)
    assert.equal((await renamed.json()).data.id, data.id)
    assert.equal((await app.request(blue + '/tenant')).status, 404)
    const green = 'https://green.test.example/tenant'
    assert.equal((await (await app.request(green)).json()).data.enabled, false)
    assert.equal((await app.request(green, {method: 'DELETE'})).status, 204)
    assert.equal((await app.request(green)).status, 404)
  `)
})

test('the tenants collection name is reserved even when application routes use a different path', () => {
  runMulti(`
    const app = new FineServer()
    assert.throws(() => app.register(new Collection({
      name: 'tenants', path: '/clients', schema: NamedResource
    })), /reserved/)
  `)
})

test.each(['/tenant', '/tenants'])('Multi rejects an application collection overlapping %s at startup', (path) => {
  runMulti(`
    const app = new FineServer()
    app.register(new Collection({ name: 'other', path: '${path}', schema: NamedResource }))
    await assert.rejects(app.open(), /reserved/)
  `)
})

test('a tenant with application records survives a rejected deletion and keeps its data after renaming', () => {
  runMulti(`
    const app = new FineServer()
    app.register(new Collection({ name: 'orders', schema: NamedResource }))
    await app.open()
    await app.request(deployment + '/tenants', registration)
    const order = await app.request(blue + '/orders', request('POST', {name: 'Order 1'}))
    assert.equal(order.status, 201)
    assert.equal((await app.request(blue + '/tenant', {method: 'DELETE'})).status, 409)
    const renamed = await app.request(blue + '/tenant', request('PATCH', {domain: 'new.test.example'}))
    assert.equal(renamed.status, 200)
    const orders = await app.request('https://new.test.example/orders')
    assert.deepEqual((await orders.json()).data, [(await order.json()).data])
  `)
})

test('management paths and the deployment host cannot fall through to application handlers', () => {
  runMulti(`
    const app = new FineServer()
    app.all('*', c => c.text('application'))
    await app.open()
    await app.request(deployment + '/tenants', registration)
    for (const url of [deployment + '/orders', deployment + '/tenant', blue + '/tenants']) {
      assert.equal((await app.request(url)).status, 404, url)
    }
    assert.equal((await app.request(blue + '/tenant', {method: 'POST'})).status, 404)
    const updated = await app.request(blue + '/tenant', request('PATCH', { name: 'Updated' }))
    assert.equal(updated.status, 200)
    assert.equal((await (await app.request(blue + '/tenant')).json()).data.name, 'Updated')
    assert.equal((await app.request(blue + '/tenant', {method: 'DELETE'})).status, 204)
  `)
})

test('an action cannot run with a tenant supplied by application middleware', () => {
  runMulti(`
    import { z } from 'zod'
    const app = new FineServer()
    app.use('/owner', async (c, next) => {
      c.set('tenant', { ...c.var.tenant, id: c.req.header('X-Tenant-Id') })
      await next()
    })
    app.action({
      name: 'owner', method: 'GET', path: '/owner', input: z.object({}), output: z.uuid(),
      handler: c => c.var.tenant.id
    })
    await app.open()
    await app.request(deployment + '/tenants', registration)
    const response = await app.request(blue + '/owner', { headers: { 'X-Tenant-Id': crypto.randomUUID() } })
    assert.equal(response.status, 403)
  `)
})

test('downstream middleware cannot replace the tenant selected by the hostname', () => {
  runMulti(`
    import { Controller } from 'seemsfine/controllers'
    class OrderController extends Controller {
      async list() {
        throw new Error('Forged tenant reached a controller override')
      }
    }
    const app = new FineServer()
    app.use(async (c, next) => {
      c.set('tenant', { ...c.var.tenant, id: c.req.header('X-Tenant-Id') })
      await next()
    })
    app.register(new Collection({ name: 'orders', schema: NamedResource, controller: OrderController }))
    await app.open()
    await app.request(deployment + '/tenants', registration)
    const other = await app.request(deployment + '/tenants', request('POST', {
      name: 'Green', domain: 'green.test.example'
    }))
    const {data} = await other.json()
    const response = await app.request(blue + '/orders', { headers: { 'X-Tenant-Id': data.id } })
    assert.equal(response.status, 403)
  `)
})
