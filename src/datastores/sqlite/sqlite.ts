import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { config } from 'seemsfine/config'

import type { DatastoreBackend } from '../backend.ts'
import { ConnectionError } from '../../server/errors/errors.ts'

/** Retain the underlying failure for server diagnostics. */
function connectionError(cause: unknown) {
  const error = new ConnectionError()

  error.cause = cause

  return error
}

/**
 * Open a caller-owned database on local disk or use :memory: for a temporary one.
 * Lock waits can block the event loop for up to five seconds per statement. A live database
 * may have uncheckpointed changes in its -wal file, so copying the main file alone is unsafe.
 */
export function createSqliteDatastore(path = config.sqlitePath): DatastoreBackend {
  let db: Database

  try {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    db = new Database(path, { create: true, strict: true })
  } catch (cause) {
    throw connectionError(cause)
  }

  try {
    db.run('PRAGMA busy_timeout = 5000')

    try {
      db.run('PRAGMA journal_mode = WAL')
    } catch {
      // A writer can prevent the mode change. Check that the file is readable in its current mode below.
    }
    db.query('PRAGMA schema_version').get()
  } catch (cause) {
    db.close()
    throw connectionError(cause)
  }

  return {
    /** Check that SQLite can still execute a statement. */
    async ping() {
      try {
        db.query('SELECT 1').get()
      } catch (cause) {
        throw connectionError(cause)
      }
    },

    /** Release the SQLite connection. */
    async close() {
      db.close()
    },
  }
}
