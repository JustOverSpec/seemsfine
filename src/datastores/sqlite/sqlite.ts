import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import type { Datastore } from '../datastore.ts'
import { ConnectionError } from '#errors'
import { config, initializeConfig } from '#services'
import { prepareRecords, SqliteOperations } from './operations.ts'
import { enforceRelationships } from './relationships.ts'
import { enforceUnique } from './unique.ts'

/** Wrap the SQLite failure in a public connection error and retain the cause for server diagnostics. */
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

  /**
   * Enable recursive triggers on each connection so a cascade can continue through several levels
   * of the same relationship. Prefer WAL for concurrent readers, but a busy writer may prevent
   * switching modes. Reading the schema version then distinguishes a usable file from an unreadable
   * one, which a constant query could miss because it needs no database pages.
   */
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

  /** Check every access so even handles created before shutdown reject work on a closed connection. */
  #getOpenConnection() {
    if (this.#closed) throw new ConnectionError()

    return this.#db
  }

  /** Delay table creation until the first record operation so a health check needs no schema changes. */
  #getRecordConnection() {
    const db = this.#getOpenConnection()

    if (!this.#recordsReady) {
      prepareRecords(db)
      this.#recordsReady = true
    }

    return db
  }

  /** Defer table setup when binding an owner so creating a handle needs no write lock. */
  readonly getScopedOperations: Datastore['getScopedOperations'] = (owner) => {
    this.#getOpenConnection()

    return new SqliteOperations(() => this.#getRecordConnection(), owner)
  }

  /** Install relationship rules together so a failed change cannot leave a partially updated graph. */
  readonly enforceRelationships: NonNullable<Datastore['enforceRelationships']> = async (collections) => {
    enforceRelationships(this.#getRecordConnection(), collections)
  }

  /** Persist unique indexes by owner so different tenants can reuse the same values. */
  readonly enforceUnique: Datastore['enforceUnique'] = async (collection, fields) => {
    enforceUnique(this.#getRecordConnection(), collection, fields)
  }

  /** Run a constant query so health checks can verify the connection before any tables exist. */
  readonly ping = async () => {
    try {
      this.#db.query('SELECT 1').get()
    } catch (cause) {
      throw createConnectionError(cause)
    }
  }

  /** Close SQLite and mark the handle closed so existing scopes reject further operations. */
  readonly close = async () => {
    this.#db.close()
    this.#closed = true
  }
}

/** Open a SQLite connection synchronously for callers that choose a path directly. */
export function createSqliteDatastore(path?: string): SqliteDatastore {
  return new SqliteDatastore(path)
}
