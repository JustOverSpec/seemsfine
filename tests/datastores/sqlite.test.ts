import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSqliteDatastore, SqliteDatastore } from '#datastores'
import { ConnectionError, InputValidationError } from '#errors'
import { runScript } from '../run-script.ts'

test('an in-memory connection responds to a ping and closes repeatedly', async () => {
  const store = createSqliteDatastore(':memory:')

  await store.ping()
  await store.close()
  await store.close()
})

test('a closed connection rejects a ping with a connection error', async () => {
  const store = createSqliteDatastore(':memory:')

  await store.close()
  await expect(store.ping()).rejects.toBeInstanceOf(ConnectionError)
})

/** Give each test a private directory so SQLite files and sidecars cannot affect other tests. */
function databaseFile() {
  const directory = mkdtempSync(join(tmpdir(), 'seemsfine-sqlite-'))

  return {
    path: join(directory, 'test.sqlite'),
    /** Remove the whole directory so SQLite sidecars are cleaned up along with the database. */
    [Symbol.dispose]() {
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

test('opening creates missing parent directories and a database file', async () => {
  using file = databaseFile()
  const path = join(file.path, 'nested', 'test.sqlite')
  const store = createSqliteDatastore(path)

  await store.close()
  expect(await Bun.file(path).exists()).toBe(true)
})

test.each([import.meta.dir, join(import.meta.path, 'child', 'test.sqlite')])(
  'opening an invalid file or parent preserves its cause (%s)',
  (path) => {
    expect(() => createSqliteDatastore(path)).toThrow(ConnectionError)
    expect(() => createSqliteDatastore(path)).toThrow(expect.objectContaining({ cause: expect.any(Error) }))
  },
)

test('opening rejects a malformed database even when SQLite can execute a constant query', () => {
  using file = databaseFile()

  writeFileSync(file.path, 'this is not a SQLite database')
  expect(() => createSqliteDatastore(file.path)).toThrow(ConnectionError)
})

test('opening an existing database enables WAL without changing application data', async () => {
  using file = databaseFile()
  using db = new Database(file.path)

  db.run('PRAGMA journal_mode = DELETE')
  db.run('CREATE TABLE notes (text TEXT)')
  db.run("INSERT INTO notes VALUES ('preserved')")
  const store = createSqliteDatastore(file.path)

  await store.close()
  using reopened = new Database(file.path)

  expect(reopened.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
  expect(reopened.query('SELECT * FROM notes').all()).toEqual([{ text: 'preserved' }])
})

test('opening still succeeds when a writer prevents the switch to WAL', async () => {
  using file = databaseFile()
  using writer = new Database(file.path)

  writer.run('PRAGMA journal_mode = DELETE')
  writer.run('BEGIN IMMEDIATE')
  const store = createSqliteDatastore(file.path)

  await store.ping()
  await store.close()
  expect(writer.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'delete' })
})

test('opening waits for a short exclusive lock in another process', async () => {
  using file = databaseFile()
  const script = `
    import { Database } from 'bun:sqlite'
    const db = new Database(process.argv[1])
    db.run('BEGIN EXCLUSIVE')
    console.log('locked')
    Bun.sleepSync(300)
    db.run('ROLLBACK')
  `
  // Opening blocks this thread. A separate process can release the lock while the opener waits.
  const holder = Bun.spawn([process.execPath, '--no-env-file', '-e', script, file.path])

  try {
    const { value } = await holder.stdout.getReader().read()

    expect(new TextDecoder().decode(value)).toBe('locked\n')
    const store = createSqliteDatastore(file.path)

    await store.ping()
    await store.close()
  } finally {
    await holder.exited
  }
})

test('standalone openDatastore initializes configuration without publishing the connection', async () => {
  using file = databaseFile()
  const script = `
    import assert from 'node:assert/strict'
    import { openDatastore } from 'seemsfine/datastores'
    import { config, datastore } from 'seemsfine/services'
    const store = await openDatastore()
    assert.equal(config.sqlitePath, process.env.FINE_SQLITE_PATH)
    assert.throws(() => datastore.ping, /open/)
    await store.close()
  `

  runScript(script, { FINE_SQLITE_PATH: file.path })
  expect(await Bun.file(file.path).exists()).toBe(true)
})

test('record operations retain SQL failure details as a query error cause', async () => {
  using file = databaseFile()
  using db = new Database(file.path)

  db.run('CREATE TABLE fine_records (unrelated TEXT)')
  const store = createSqliteDatastore(file.path)

  try {
    const records = store.getScopedOperations({ solo: true })

    await expect(records.get('notes', 'a')).rejects.toMatchObject({ name: 'QueryError', cause: expect.any(Error) })
  } finally {
    await store.close()
  }
})

test('connections share atomic uniqueness and conditional updates across reopen', async () => {
  using file = databaseFile()
  const first = createSqliteDatastore(file.path)
  const second = createSqliteDatastore(file.path)
  const owner = { tenantId: 'blue' }
  const original = { id: 'a', code: 42 }
  const next = { id: 'a', code: 43 }

  try {
    const left = first.getScopedOperations(owner)
    const right = second.getScopedOperations(owner)

    await first.enforceUnique('notes', ['code'])
    await left.create('notes', original)
    await expect(right.create('notes', { id: 'b', code: 42 })).rejects.toMatchObject({ detail: 'code' })
    const read = await right.get('notes', 'a')

    if (!read) throw new Error('Missing record on second connection')

    expect(await left.update('notes', next, original)).toBe(true)
    expect(await right.update('notes', { id: 'a', code: 44 }, read)).toBe(false)
  } finally {
    await first.close()
    await second.close()
  }

  const reopened = createSqliteDatastore(file.path)

  try {
    const records = reopened.getScopedOperations(owner)

    expect(await records.get('notes', 'a')).toEqual(next)
    await expect(records.create('notes', { id: 'b', code: 43 })).rejects.toMatchObject({ detail: 'code' })

    using writer = new Database(file.path)

    // Reserve the writer on another connection to prove that reinstalling an identical index only reads.
    writer.run('BEGIN IMMEDIATE')
    await reopened.enforceUnique('notes', ['code'])
    writer.run('ROLLBACK')
  } finally {
    await reopened.close()
  }
})

test('openDatastore rejects rather than throwing synchronously on connection failure', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConnectionError } from 'seemsfine'
    import { openDatastore } from 'seemsfine/datastores'
    const opening = openDatastore()
    await assert.rejects(opening, ConnectionError)
  `

  runScript(script, { FINE_SQLITE_PATH: import.meta.dir })
})

test('the synchronous compatibility factory and constructor expose the same SQLite backend', async () => {
  const fromFactory = createSqliteDatastore(':memory:')
  const fromConstructor = new SqliteDatastore(':memory:')

  try {
    expect(fromFactory).toBeInstanceOf(SqliteDatastore)
    await fromConstructor.ping()
  } finally {
    await fromConstructor.close()
    await fromFactory.close()
  }
})

test('binding a scope does not create tables before the first record operation', async () => {
  using file = databaseFile()
  const store = new SqliteDatastore(file.path)

  try {
    const notes = store.getScopedOperations({ solo: true })
    using observer = new Database(file.path)

    expect(observer.query("SELECT name FROM sqlite_schema WHERE type = 'table'").all()).toEqual([])
    expect(await notes.get('notes', 'a')).toBeNull()
  } finally {
    await store.close()
  }
})

test('SQLite refuses records that exceed its JSON nesting limit', async () => {
  const store = new SqliteDatastore(':memory:')

  try {
    const notes = store.getScopedOperations({ solo: true })
    const nested = JSON.parse('['.repeat(1500) + ']'.repeat(1500))

    await expect(notes.create('notes', { id: 'a', nested })).rejects.toBeInstanceOf(InputValidationError)
    expect(await notes.get('notes', 'a')).toBeNull()
  } finally {
    await store.close()
  }
})

test('relationships survive a new connection and unchanged rules need no write lock', async () => {
  using file = databaseFile()
  const first = createSqliteDatastore(file.path)
  const parent = {
    target: 'folders',
    field: 'folderId',
    onDelete: 'cascade',
    required: true,
    nullable: false,
    parent: true,
  } as const
  const rules = new Map([['notes', [parent]]])

  try {
    await first.enforceRelationships(rules)
  } finally {
    await first.close()
  }

  const reopened = createSqliteDatastore(file.path)

  try {
    const records = reopened.getScopedOperations({ solo: true })

    await expect(records.create('notes', { id: 'n', folderId: 'missing' })).rejects.toMatchObject({ status: 404 })
    using writer = new Database(file.path)

    writer.run('BEGIN IMMEDIATE')
    await reopened.enforceRelationships(rules)
    writer.run('ROLLBACK')
  } finally {
    await reopened.close()
  }
}, 10000)

test('an explicit SQLite path checks deployment settings only when binding a valid tenant scope', () => {
  runScript(
    `import assert from 'node:assert/strict'
     import { ConfigurationError } from 'seemsfine'
     import { SqliteDatastore } from 'seemsfine/datastores'
     import { config } from 'seemsfine/services'
     const store = new SqliteDatastore(':memory:')
     const solo = store.getScopedOperations({ solo: true })
     await solo.create('orders', { id: 'first' })
     assert.throws(() => store.getScopedOperations({ tenantId: '' }), TypeError)
     assert.throws(() => store.getScopedOperations({ tenantId: 'blue' }), ConfigurationError)
     assert.throws(() => config.deploymentMode, /initializeConfig/)
     await store.close()`,
    { FINE_DEPLOYMENT_MODE: 'MISSING' },
  )
})

test('binding a tenant on an explicit SQLite path initializes the Multi registration check', () => {
  runScript(
    `import assert from 'node:assert/strict'
     import { SqliteDatastore } from 'seemsfine/datastores'
     import { config } from 'seemsfine/services'
     const store = new SqliteDatastore(':memory:')
     await store.ping()
     assert.throws(() => config.deploymentMode, /initializeConfig/)
     const tenant = store.getScopedOperations({ tenantId: 'missing' })
     assert.equal(config.deploymentMode, 'MULTI')
     await assert.rejects(tenant.create('orders', { id: 'first' }), { name: 'RecordNotFoundError' })
     await store.close()`,
    { FINE_DEPLOYMENT_MODE: 'MULTI' },
  )
})

test('Multi rejects stale tenant writes even when another connection deletes the registration', () => {
  using file = databaseFile()

  runScript(
    `import assert from 'node:assert/strict'
     import { openDatastore } from 'seemsfine/datastores'
     const admin = await openDatastore()
     const app = await openDatastore()
     const deployment = admin.getScopedOperations({ deployment: true })
     const tenant = app.getScopedOperations({ tenantId: 'blue' })
     await deployment.create('tenants', { id: 'blue' })
     await tenant.create('orders', { id: 'first' })
     await tenant.delete('orders', 'first')
     await deployment.delete('tenants', 'blue')
     await deployment.create('tenants', { id: 'BLUE' })
     await assert.rejects(tenant.create('orders', { id: 'late' }), { name: 'RecordNotFoundError' })
     assert.equal(await tenant.get('orders', 'late'), null)
     await app.close()
     await admin.close()`,
    { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_SQLITE_PATH: file.path },
  )
})
