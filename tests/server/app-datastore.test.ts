import { expect, spyOn, test } from 'bun:test'

import * as datastores from '#datastores'
import { createSqliteDatastore } from '#datastores'
import { ConfigurationError, ConnectionError, FineServer } from '#server'
import { datastore as activeDatastore, log as sharedLogger } from '#services'
import { runScript } from '../run-script.ts'

test('only one server can start, run or close at a time', async () => {
  const first = new FineServer()
  const second = new FineServer()

  try {
    const opening = first.open()

    await expect(second.open()).rejects.toBeInstanceOf(ConfigurationError)
    await opening
    const original = first.datastore

    await expect(second.open()).rejects.toBeInstanceOf(ConfigurationError)
    await first.datastore.ping()
    const closing = first.close()

    await expect(second.open()).rejects.toBeInstanceOf(ConfigurationError)
    await closing
    await first.close()
    await expect(original.ping()).rejects.toBeInstanceOf(ConnectionError)
    await second.open()
    await second.datastore.ping()
  } finally {
    await Promise.all([first.close(), second.close()])
  }
})

test('the server closes its fallback connection when JavaScript supplies null', async () => {
  // @ts-expect-error Pass null as a JavaScript caller could to check who closes the fallback connection.
  const app = new FineServer({ datastore: null })

  await app.open()
  const original = app.datastore

  await app.close()
  await expect(original.ping()).rejects.toBeInstanceOf(ConnectionError)
})

test('a supplied datastore remains open for its owner', async () => {
  const datastore = createSqliteDatastore(':memory:')

  try {
    const app = new FineServer({ datastore })

    await app.open()
    expect(activeDatastore).toBe(datastore)
    await app.close()
    await datastore.ping()
    await app.open()
    expect(app.datastore).toBe(datastore)
    await app.close()
  } finally {
    await datastore.close()
  }
})

test.each(['SOLO', 'MULTI'])('%s opens the configured path only when needed', (mode) => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConnectionError, FineServer } from 'seemsfine'
    import { createSqliteDatastore } from 'seemsfine/datastores'
    await assert.rejects(new FineServer().open(), ConnectionError)
    const datastore = createSqliteDatastore(':memory:')
    const app = new FineServer({ datastore })
    app.get('/', async c => {
      await app.datastore.ping()
      return c.text(c.var.tenant?.domain ?? 'solo')
    })
    await app.open()
    if (process.env.FINE_DEPLOYMENT_MODE === 'MULTI') {
      const created = await app.request('http://deployment.seemsfine.localhost/tenants', {
        method: 'POST', body: JSON.stringify({ name: 'Blue', domain: 'blue.seemsfine.localhost' })
      })
      assert.equal(created.status, 201)
    }
    const response = await app.request('http://blue.seemsfine.localhost/')
    console.log(await response.text())
    await app.close()
    await datastore.ping()
    await datastore.close()
  `
  const result = runScript(script, {
    FINE_DEPLOYMENT_MODE: mode,
    FINE_SQLITE_PATH: import.meta.dir,
    FINE_SERVER_LOG_LEVEL: 'silent',
  })

  expect(result.stdout.trim()).toBe(mode === 'MULTI' ? 'blue.seemsfine.localhost' : 'solo')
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

test('routes registered before startup stay unavailable until the server opens', async () => {
  const app = new FineServer()
  let calls = 0

  app.get('/', (c) => {
    calls++

    return c.text('ready')
  })

  expect(() => app.logger).toThrow(/open/)
  expect(() => app.datastore).toThrow(/open/)
  const unavailable = await app.request('/')

  expect(unavailable.status).toBe(503)
  expect(await unavailable.json()).toEqual({
    errors: [{ status: 503, title: 'Service Unavailable', detail: 'The service is temporarily unavailable' }],
  })
  expect(calls).toBe(0)
  await app.open()
  expect(await (await app.request('/')).text()).toBe('ready')
  expect(calls).toBe(1)
  await app.close()
})

test('a failing router is rejected before opening storage', async () => {
  const router = {
    name: 'failing router',
    /** Fail middleware registration to check that router setup precedes opening storage. */
    add() {
      throw new Error('router setup failed')
    },
    /** Throw on dispatch to catch any use of a router that failed to initialize. */
    match(): never {
      throw new Error('unexpected dispatch')
    },
  }
  const supplied = createSqliteDatastore(':memory:')
  const opening = spyOn(datastores, 'openDatastore')

  try {
    expect(() => new FineServer({ router })).toThrow('router setup failed')
    expect(() => new FineServer({ router, datastore: supplied })).toThrow('router setup failed')
    expect(opening).not.toHaveBeenCalled()
    await supplied.ping()
  } finally {
    opening.mockRestore()
    await supplied.close()
  }
})

test('successive servers share frozen settings and a logger but open distinct connections', async () => {
  const first = new FineServer()
  const second = new FineServer()

  await first.open()
  const logger = first.logger
  const datastore = first.datastore

  await first.close()
  await second.open()

  try {
    expect(first.config).toBeDefined()
    expect(Object.isFrozen(first.config)).toBe(true)
    expect(first.config).toBe(second.config)
    expect(logger).toBe(sharedLogger)
    expect(logger).toBe(second.logger)
    expect(datastore).not.toBe(second.datastore)
  } finally {
    await Promise.all([first.close(), second.close()])
  }
})

test('concurrent and repeated opens share startup and a failed attempt leaves the server retryable', async () => {
  const app = new FineServer()
  const pending = Promise.withResolvers<datastores.Datastore>()
  const connection = createSqliteDatastore(':memory:')
  const opening = spyOn(datastores, 'openDatastore')
    .mockRejectedValueOnce(new ConnectionError())
    .mockReturnValueOnce(pending.promise)

  app.get('/', (c) => c.text('ready'))

  try {
    await expect(app.open()).rejects.toBeInstanceOf(ConnectionError)
    expect(() => activeDatastore.ping).toThrow(/open/)
    expect((await app.request('/')).status).toBe(503)
    const first = app.open()
    const second = app.open()

    expect((await app.request('/')).status).toBe(503)
    expect(() => app.datastore).toThrow(/open/)
    expect(() => activeDatastore.ping).toThrow(/open/)
    pending.resolve(connection)
    await Promise.all([first, second])
    await app.open()
    expect(opening).toHaveBeenCalledTimes(2)
    expect(app.datastore).toBe(connection)
    expect((await app.request('/')).status).toBe(200)
  } finally {
    pending.resolve(connection)
    opening.mockRestore()
    await app.close()
    await connection.close()
  }
})

test('closing during startup prevents publication and releases the connection once before reopening', async () => {
  const app = new FineServer()
  const pending = Promise.withResolvers<datastores.Datastore>()
  const first = createSqliteDatastore(':memory:')
  const second = createSqliteDatastore(':memory:')
  // Hold startup and connection cleanup independently. This exposes the interval where the first
  // connection exists but must stay unpublished, and a queued reopen must wait for cleanup.
  const release = Promise.withResolvers<void>()
  const close = spyOn(first, 'close').mockImplementationOnce(() => release.promise)
  const opening = spyOn(datastores, 'openDatastore').mockReturnValueOnce(pending.promise).mockResolvedValueOnce(second)

  app.get('/', (c) => c.text('ready'))

  try {
    await app.close()
    const startup = app.open()
    const closing = Promise.all([app.close(), app.close()])

    pending.resolve(first)
    await startup
    expect(() => app.datastore).toThrow(/open/)
    expect(() => activeDatastore.ping).toThrow(/open/)
    expect((await app.request('/')).status).toBe(503)
    expect(close).toHaveBeenCalledTimes(1)
    const reopen = app.open()

    expect((await app.request('/')).status).toBe(503)
    expect(opening).toHaveBeenCalledTimes(1)
    release.resolve()
    await closing
    await expect(new FineServer().open()).rejects.toBeInstanceOf(ConfigurationError)
    await reopen
    expect(activeDatastore).toBe(second)
    expect((await app.request('/')).status).toBe(200)
    await app.close()
    await expect(second.ping()).rejects.toBeInstanceOf(ConnectionError)
    expect((await app.request('/')).status).toBe(503)
    expect(() => app.logger).toThrow(/open/)
  } finally {
    pending.resolve(first)
    release.resolve()
    opening.mockRestore()
    close.mockRestore()
    await first.close()
    await second.close()
  }
})

test('closing a failed opening does not clear the next attempt', async () => {
  const app = new FineServer()
  const pending = Promise.withResolvers<datastores.Datastore>()
  const connection = createSqliteDatastore(':memory:')
  const opening = spyOn(datastores, 'openDatastore')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(connection)

  try {
    // Queue the retry before rejecting the original promise so its failure handler runs with a new opening pending.
    const failed = app.open()
    const closed = app.close()
    const retry = app.open()

    pending.reject(new ConnectionError())
    await expect(failed).rejects.toBeInstanceOf(ConnectionError)
    await closed
    await retry
    expect(activeDatastore).toBe(connection)
    await expect(new FineServer().open()).rejects.toBeInstanceOf(ConfigurationError)
    expect(opening).toHaveBeenCalledTimes(2)
  } finally {
    opening.mockRestore()
    await app.close()
    await connection.close()
  }
})
