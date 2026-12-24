import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ConnectionError } from 'seemsfine'
import { createSqliteDatastore } from 'seemsfine/datastores'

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

/** Isolate database files and any SQLite sidecars for this test. */
function databaseFile() {
  const directory = mkdtempSync(join(tmpdir(), 'seemsfine-sqlite-'))

  return {
    path: join(directory, 'test.sqlite'),
    /** Remove temporary files after all handles have been released. */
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

test('openDatastore uses the configured path', async () => {
  using file = databaseFile()
  const result = Bun.spawnSync(
    [
      process.execPath,
      '--no-env-file',
      '-e',
      "import { openDatastore } from 'seemsfine/datastores'; await openDatastore().close()",
    ],
    { env: { FINE_SQLITE_PATH: file.path } },
  )

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(await Bun.file(file.path).exists()).toBe(true)
})
