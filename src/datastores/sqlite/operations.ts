import type { Database } from 'bun:sqlite'

import type { DatastoreOperations, DatastoreScope } from '../datastore.ts'
import { ConstraintViolationError, InputValidationError, RecordNotFoundError } from '#errors'
import { config, initializeConfig } from '#services'
import { DatastoreRecord, ListPage } from '../datastore.ts'
import { buildListQuery } from './query-builder.ts'
import { query, validateIdentifier } from './sql.ts'

// Reserve a single space for deployment data because tenant IDs cannot be blank and Solo uses the empty string.
const deploymentOwner = ' '

/** Require exactly one owner so malformed scopes cannot fall back to another owner's data. */
function resolveOwnerKey(scope: DatastoreScope) {
  if (scope && typeof scope === 'object' && !Array.isArray(scope) && Reflect.ownKeys(scope).length === 1) {
    if (Object.hasOwn(scope, 'solo') && scope.solo === true) return ''
    if (Object.hasOwn(scope, 'deployment') && scope.deployment === true) return deploymentOwner
    if (Object.hasOwn(scope, 'tenantId')) return validateIdentifier(scope.tenantId ?? '')
  }

  throw new TypeError('Expected an explicit Solo, deployment or tenant scope')
}

type StoredRow = { document: string }

/** Check the serialized document so its ID and ownership cannot diverge from the row that stores it. */
function serialize(db: Database, record: DatastoreRecord) {
  let id: string
  let document: string

  try {
    id = DatastoreRecord.parse(record).id
    document = JSON.stringify(record)

    // A getter or toJSON can change the payload after validation. Never bind an ID from a later read.
    const stored = JSON.parse(document)

    if (stored.id !== id || Object.hasOwn(stored, 'tenantId')) throw new TypeError('Inconsistent record identity')
  } catch (cause) {
    const error = new InputValidationError(422, 'invalid datastore record')

    error.cause = cause

    throw error
  }

  if (!query(() => db.query('SELECT 1 WHERE json_valid(?)').get(document))) {
    throw new InputValidationError(422, 'record is nested too deeply')
  }

  return { id, document }
}

/** Create the records table only on first use so opening a connection requires no write lock. */
export function prepareRecords(db: Database) {
  query(() =>
    db.run(`CREATE TABLE IF NOT EXISTS fine_records (
      collection TEXT NOT NULL,
      owner TEXT NOT NULL,
      id TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (collection, owner, id)
    ) STRICT`),
  )
}

/** Keep each operation bound to its original owner even when callers detach it. */
export class SqliteOperations implements DatastoreOperations {
  readonly #owner: string
  readonly #connection: () => Database
  readonly #requireRegistration: boolean

  /** Resolve registration requirements here so opening a database by path cannot bypass Multi tenant checks. */
  constructor(connection: () => Database, scope: DatastoreScope) {
    this.#owner = resolveOwnerKey(scope)
    this.#connection = connection
    const tenantOwned = this.#owner !== '' && this.#owner !== deploymentOwner

    if (tenantOwned) initializeConfig()
    this.#requireRegistration = tenantOwned && config.deploymentMode === 'MULTI'
  }

  /** Use a plain insert so a duplicate ID raises a conflict instead of overwriting the original record. */
  readonly create: DatastoreOperations['create'] = async (collection, record) => {
    const db = this.#connection()
    const { id, document } = serialize(db, record)
    const insert = 'INSERT INTO fine_records (collection, owner, id, document)'
    const values = [validateIdentifier(collection), this.#owner, id, document]

    if (this.#requireRegistration) {
      // Check the registration in the write itself. Another connection can delete it after request resolution.
      const result = query(() =>
        db
          .query(`${insert} SELECT ?, ?, ?, ? FROM fine_records WHERE collection = 'tenants' AND owner = ? AND id = ?`)
          .run(...values, deploymentOwner, this.#owner),
      )

      if (!result.changes) throw new RecordNotFoundError()

      return
    }

    query(() => db.query(`${insert} VALUES (?, ?, ?, ?)`).run(...values))
  }

  /** Match both owner and ID so another owner’s record is indistinguishable from a missing one. */
  readonly get: DatastoreOperations['get'] = async (collection, id) => {
    const db = this.#connection()
    const row = query(() =>
      db
        .query<StoredRow, string[]>('SELECT document FROM fine_records WHERE collection = ? AND owner = ? AND id = ?')
        .get(validateIdentifier(collection), this.#owner, validateIdentifier(id)),
    )

    return row ? JSON.parse(row.document) : null
  }

  /** Bind one JSON array so even large batches use a fixed number of SQLite parameters. */
  readonly getByIds: DatastoreOperations['getByIds'] = async (collection, ids) => {
    const db = this.#connection()

    if (!Array.isArray(ids)) throw new TypeError('Expected an array of IDs')
    const keys = Array.from(ids, validateIdentifier)
    const rows = query(() =>
      db
        .query<StoredRow & { id: string }, string[]>(
          `SELECT id, document FROM fine_records WHERE collection = ? AND owner = ?
            AND id IN (SELECT value FROM json_each(?))`,
        )
        .all(validateIdentifier(collection), this.#owner, JSON.stringify(keys)),
    )

    return new Map(rows.map(({ id, document }) => [id, JSON.parse(document)]))
  }

  /** Read both queries in one transaction so a concurrent write cannot change the total between reads. */
  readonly list: DatastoreOperations['list'] = async (collection, page) => {
    const db = this.#connection()
    const parsed = ListPage.safeParse(page)

    if (!parsed.success) throw new InputValidationError(422, 'invalid list page')

    const { offset, limit } = parsed.data
    const { pageQuery, countQuery, values, paths } = buildListQuery(collection, this.#owner, parsed.data)

    return query(() =>
      db.transaction(() => {
        const rows = db.query<StoredRow, (string | number)[]>(pageQuery).all(...values, ...paths, limit, offset)
        const count = db.query<{ total: number }, string[]>(countQuery).get(...values)

        return { records: rows.map((row) => JSON.parse(row.document)), total: count?.total ?? 0 }
      })(),
    )
  }

  /** Compare and replace in one statement so a stale writer cannot overwrite a newer document. */
  readonly update: DatastoreOperations['update'] = async (collection, next, expected) => {
    const db = this.#connection()
    const { id, document } = serialize(db, next)
    const result = query(() =>
      db
        .query(`UPDATE fine_records SET document = ?
            WHERE collection = ? AND owner = ? AND id = ? AND document = ?`)
        .run(document, validateIdentifier(collection), this.#owner, id, serialize(db, expected).document),
    )

    return result.changes > 0
  }

  /** Check every collection before committing a tenant deletion so even unregistered collections keep their owner. */
  readonly delete: DatastoreOperations['delete'] = async (collection, id) => {
    const db = this.#connection()
    const statement = 'DELETE FROM fine_records WHERE collection = ? AND owner = ? AND id = ?'
    const values = [validateIdentifier(collection), this.#owner, validateIdentifier(id)]

    if (this.#owner !== deploymentOwner || collection !== 'tenants') {
      return query(() => db.query(statement).run(...values).changes > 0)
    }

    return query(() =>
      db.transaction(() => {
        if (!db.query(statement).run(...values).changes) return false
        if (db.query('SELECT 1 FROM fine_records WHERE owner = ? LIMIT 1').get(id)) {
          throw new ConstraintViolationError(409, 'tenant still owns records')
        }

        return true
      })(),
    )
  }
}
