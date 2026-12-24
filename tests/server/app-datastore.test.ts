import { expect, test } from 'bun:test'

import { ConnectionError, FineServer } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'

test('each server owns an independent connection and can close it repeatedly', async () => {
  const first = new FineServer()
  const second = new FineServer()

  await first.datastore.ping()
  await first.close()
  await first.close()
  await expect(first.datastore.ping()).rejects.toBeInstanceOf(ConnectionError)
  await second.datastore.ping()
  await second.close()
})

test('the server closes its fallback connection when JavaScript supplies null', async () => {
  // @ts-expect-error JavaScript callers can pass null despite the optional TypeScript property.
  const app = new FineServer({ datastore: null })

  await app.close()
  await expect(app.datastore.ping()).rejects.toBeInstanceOf(ConnectionError)
})

test('a supplied datastore remains open for its owner', async () => {
  const datastore = createSqliteDatastore(':memory:')

  try {
    const app = new FineServer({ datastore })

    expect(app.datastore).toBe(datastore)
    await app.close()
    await datastore.ping()
  } finally {
    await datastore.close()
  }
})

test.each(['SOLO', 'MULTI'])('%s opens the configured path only when needed', (mode) => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConfigurationError, ConnectionError, FineServer } from 'seemsfine'
    import { createSqliteDatastore } from 'seemsfine/datastores'
    const resolveDomain = hostname => ({ hostname })
    if (process.env.FINE_DEPLOYMENT_MODE === 'MULTI') {
      assert.throws(() => new FineServer(), ConfigurationError)
    }
    assert.throws(() => new FineServer({ resolveDomain }), ConnectionError)
    const datastore = createSqliteDatastore(':memory:')
    const app = new FineServer({ datastore, resolveDomain })
    app.get('/', async c => {
      await app.datastore.ping()
      return c.text(c.var.domain?.hostname ?? 'solo')
    })
    const response = await app.request('http://blue.seemsfine.localhost/')
    console.log(await response.text())
    await app.close()
    await datastore.close()
  `
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], {
    env: { FINE_DEPLOYMENT_MODE: mode, FINE_SQLITE_PATH: import.meta.dir },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString().trim()).toBe(mode === 'MULTI' ? 'blue.seemsfine.localhost' : 'solo')
})

test('the connectivity example checks SQLite through an application route', async () => {
  const { default: app } = await import('../../examples/05-database-connectivity.ts')

  try {
    const response = await app.request('/db')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ database: 'connected' })
  } finally {
    await app.close()
  }
})
