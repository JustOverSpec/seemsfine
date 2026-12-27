import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import type { Datastore } from '../datastore.ts'
import { ConnectionError } from '#errors'
import { config, initializeConfig } from '#services'
import { prepareRecords, SqliteOperations } from './operations.ts'
import { enforceRelationships } from './relationships.ts'
import { enforceUnique } from './unique.ts'

/** Retain the underlying failure for server diagnostics. */
function createConnectionError(cause: unknown) {
  const error = new ConnectionError()

  error.cause = cause

  return error
}

/**
 * Open a caller-owned database on local disk or use :memory: for a temporary one.
 * Lock waits can block the event loop for up to five seconds per statement. A live database
 * may have uncheckpointed changes in its -wal file, so copying the main file alone is unsafe.
 */
export class SqliteDatastore implements Datastore {
  readonly #db: Database
  #closed = false
  #recordsReady = false

  /** Open a connection and verify the file before exposing it to callers. */
  constructor(path?: string) {
    if (path === undefined) {
      initializeConfig()
      path = config.sqlitePath
    }

    let db: Database | undefined

    try {
      if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
      db = new Database(path, { create: true, strict: true })
      db.run('PRAGMA busy_timeout = 5000')
      db.run('PRAGMA recursive_triggers = ON')

      try {
        db.run('PRAGMA journal_mode = WAL')
      } catch {
        // A writer can prevent the mode change. Check that the file is readable in its current mode below.
      }
      db.query('PRAGMA schema_version').get()
    } catch (cause) {
      db?.close()
      throw createConnectionError(cause)
    }

    this.#db = db
  }

  /** Existing scopes must also stop working after the connection closes. */
  #getOpenConnection() {
    if (this.#closed) throw new ConnectionError()

    return this.#db
  }

  /** Prepare the records table once, on the first operation that requires it. */
  #getRecordConnection() {
    const db = this.#getOpenConnection()

    if (!this.#recordsReady) {
      prepareRecords(db)
      this.#recordsReady = true
    }

    return db
  }

  /** Bind one owner without creating tables or acquiring a write lock. */
  readonly getScopedOperations: Datastore['getScopedOperations'] = (owner) => {
    this.#getOpenConnection()

    return new SqliteOperations(() => this.#getRecordConnection(), owner)
  }

  /** Install the relationship rules for all registered source collections together. */
  readonly enforceRelationships: NonNullable<Datastore['enforceRelationships']> = async (collections) => {
    enforceRelationships(this.#getRecordConnection(), collections)
  }

  /** Install persistent per-owner constraints on the shared collection. */
  readonly enforceUnique: Datastore['enforceUnique'] = async (collection, fields) => {
    enforceUnique(this.#getRecordConnection(), collection, fields)
  }

  /** Check that SQLite can still execute a statement. */
  readonly ping = async () => {
    try {
      this.#db.query('SELECT 1').get()
    } catch (cause) {
      throw createConnectionError(cause)
    }
  }

  /** Release the SQLite connection. */
  readonly close = async () => {
    this.#db.close()
    this.#closed = true
  }
}

/** Open a SQLite connection synchronously for callers that choose a path directly. */
export function createSqliteDatastore(path?: string): SqliteDatastore {
  return new SqliteDatastore(path)
}
