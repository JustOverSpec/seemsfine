import type { Database } from 'bun:sqlite'
import { SQLiteError } from 'bun:sqlite'

import type { UniqueConstraint } from '#models'
import type { DatastoreScope, GenericOperations } from '../contract.ts'
import {
  ConstraintViolationError,
  InputValidationError,
  QueryError,
  RecordNotFoundError,
  UniqueViolationError,
} from '#errors'
import { validateUnique } from '../constraints.ts'
import { DatastoreRecord, ListPage } from '../contract.ts'

/** Reject identifiers that cannot be round-tripped through SQLite text bindings. */
export function identifier(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || !value.isWellFormed()) {
    throw new TypeError('Expected a nonblank, well-formed identifier without NUL')
  }

  return value
}

/** Only an explicit Solo scope may use the empty owner key. */
function ownerKey(scope: DatastoreScope) {
  if (scope && typeof scope === 'object' && !Array.isArray(scope) && Reflect.ownKeys(scope).length === 1) {
    if (Object.hasOwn(scope, 'solo') && scope.solo === true) return ''
    if (Object.hasOwn(scope, 'tenantId')) return identifier(scope.tenantId ?? '')
  }

  throw new TypeError('Expected an explicit Solo or tenant scope')
}

/** A quoted path treats dots, brackets and quotes as part of one literal top-level field. */
export function fieldPath(field: string) {
  return `$.${JSON.stringify(field)}`
}

type StoredRow = { document: string }

/** Validate before writing and verify that serialization preserves record identity. */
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

// Hex preserves case in SQLite's case-insensitive index names and keeps arbitrary names out of SQL.
const uniquePrefix = 'fine_unique_'

/** Encode each name separately so a prefix selects the indexes or triggers for exactly one collection. */
export function encodeName(name: string) {
  return Buffer.from(JSON.stringify(name)).toString('hex')
}

/** Index and trigger definitions cannot bind parameters. Quote each literal, including the JSON field path. */
export function sqlText(text: string) {
  return `'${text.replaceAll("'", "''")}'`
}

/** Map SQLite and relationship trigger failures to public errors without exposing stored values. */
export function query<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof SQLiteError) {
      if (error.code === 'SQLITE_CONSTRAINT_TRIGGER' && error.message === 'fine_missing_target')
        throw new RecordNotFoundError()
      if (error.code === 'SQLITE_CONSTRAINT_TRIGGER' && error.message === 'fine_relationship_conflict')
        throw new ConstraintViolationError(409, 'relationship conflict')
      if (error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY')
        throw new UniqueViolationError(409, 'uniqueness violation', 'id')

      const match = error.message.match(/index 'fine_unique_[0-9a-f]+_([0-9a-f]+)(?:_[0-9a-f]+)?'$/)

      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' && match?.[1]) {
        const detail = JSON.parse(Buffer.from(match[1], 'hex').toString())

        throw new UniqueViolationError(409, 'uniqueness violation', detail)
      }

      const failure = new QueryError()

      failure.cause = error

      throw failure
    }

    throw error
  }
}

/** An expression index stores the JSON representation, so numbers, booleans and strings remain distinct. */
export function enforceUnique(db: Database, collection: string, constraints: readonly (string | UniqueConstraint)[]) {
  validateUnique(constraints)
  const prefix = `${uniquePrefix}${encodeName(identifier(collection))}_`
  const wanted = new Map<string, string>()

  for (const constraint of constraints) {
    const {
      fields,
      name,
      caseSensitive = true,
      where,
    } = typeof constraint === 'string' ? { fields: [constraint] } : constraint
    const keys = fields.map((field) => {
      const value = `NULLIF(document -> ${sqlText(fieldPath(field))}, 'null')`

      return caseSensitive ? value : `CASE WHEN json_type(${value}) = 'text' THEN lower(${value}) ELSE ${value} END`
    })
    const predicates = [`collection = ${sqlText(collection)}`]

    for (const [field, value] of Object.entries(where ?? {})) {
      predicates.push(`document -> ${sqlText(fieldPath(field))} = ${sqlText(JSON.stringify(value))}`)
    }

    const definition = `(owner, ${keys.join(', ')}) WHERE ${predicates.join(' AND ')}`
    const detail = name ?? fields.join(', ')
    // Keep existing shorthand indexes. A changed rule must be rebuilt even when its public name stays the same.
    const suffix = typeof constraint === 'string' ? '' : `_${Bun.SHA256.hash(definition, 'hex')}`

    wanted.set(prefix + encodeName(detail) + suffix, definition)
  }

  /** Read only indexes owned by this collection. Recheck under the write lock after a change. */
  function currentIndexes() {
    const indexes = query(() =>
      db
        .query<{ name: string }, [string]>(
          "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'fine_records' AND instr(name, ?) = 1",
        )
        .all(prefix),
    )

    return new Set(indexes.map(({ name }) => name))
  }

  const current = currentIndexes()

  if (current.size === wanted.size && current.isSubsetOf(wanted)) return

  query(() =>
    db
      .transaction(() => {
        const existing = currentIndexes()

        for (const index of existing.difference(wanted)) {
          db.run(`DROP INDEX "${index.replaceAll('"', '""')}"`)
        }

        for (const [index, definition] of wanted) {
          if (existing.has(index)) continue
          db.run(`CREATE UNIQUE INDEX ${index} ON fine_records ${definition}`)
        }
      })
      .immediate(),
  )
}

/**
 * Compare integer UTC seconds and exact fractional digits as a pair. SQLite rounds fractions and limits offsets
 * to 14 hours, so let it parse only the local whole seconds and apply the explicit offset ourselves.
 */
function timestamp(value: string, format: 'date' | 'time' | 'datetime') {
  if (format === 'date') return value
  if (format === 'time')
    return `(SELECT unixepoch(substr(stamp, 1, 8)), rtrim(substr(stamp, 10), '0')
    FROM (SELECT ${value} AS stamp))`

  return `(SELECT unixepoch(substr(stamp, 1, iif(substr(stamp, 17, 1) = ':', 19, 16))) -
    CASE WHEN substr(stamp, -6, 1) IN ('+', '-') THEN
      (substr(stamp, -5, 2) * 3600 + substr(stamp, -2) * 60) * iif(substr(stamp, -6, 1) = '-', -1, 1)
    ELSE 0 END,
    iif(substr(stamp, 20, 1) = '.', rtrim(substr(stamp, 21, length(stamp) - 20 -
      iif(substr(stamp, -6, 1) IN ('+', '-'), 6, 0)), 'Z0'), '')
    FROM (SELECT ${value} AS stamp))`
}

/** All record queries bind the captured owner independently of the application's JSON. */
export class SqliteGenericOperations implements GenericOperations {
  readonly #owner: string
  readonly #connection: () => Database

  /** Capture the scope once. Bound methods cannot be redirected to a different owner by their caller. */
  constructor(connection: () => Database, scope: DatastoreScope) {
    this.#owner = ownerKey(scope)
    this.#connection = connection
  }

  /** Insert without replacing an existing record. */
  readonly create: GenericOperations['create'] = async (collection, record) => {
    const db = this.#connection()
    const { id, document } = serialize(db, record)

    query(() =>
      db
        .query('INSERT INTO fine_records (collection, owner, id, document) VALUES (?, ?, ?, ?)')
        .run(identifier(collection), this.#owner, id, document),
    )
  }

  /** Treat records outside the scope as missing. */
  readonly get: GenericOperations['get'] = async (collection, id) => {
    const db = this.#connection()
    const row = query(() =>
      db
        .query<StoredRow, string[]>('SELECT document FROM fine_records WHERE collection = ? AND owner = ? AND id = ?')
        .get(identifier(collection), this.#owner, identifier(id)),
    )

    return row ? JSON.parse(row.document) : null
  }

  /** Bind one JSON array so even large batches use a fixed number of SQLite parameters. */
  readonly getMany: GenericOperations['getMany'] = async (collection, ids) => {
    const db = this.#connection()

    if (!Array.isArray(ids)) throw new TypeError('Expected an array of IDs')
    const keys = Array.from(ids, identifier)
    const rows = query(() =>
      db
        .query<StoredRow & { id: string }, string[]>(
          `SELECT id, document FROM fine_records WHERE collection = ? AND owner = ?
            AND id IN (SELECT value FROM json_each(?))`,
        )
        .all(identifier(collection), this.#owner, JSON.stringify(keys)),
    )

    return new Map(rows.map(({ id, document }) => [id, JSON.parse(document)]))
  }

  /** Read the page and total in one transaction, keeping rowid as the final tie-breaker. */
  readonly list: GenericOperations['list'] = async (collection, page) => {
    const db = this.#connection()
    const parsed = ListPage.safeParse(page)

    if (!parsed.success) throw new InputValidationError(422, 'invalid list page')

    const { offset, limit, filters = [], sort = [] } = parsed.data
    const values = [identifier(collection), this.#owner]
    let matching = 'FROM fine_records WHERE collection = ? AND owner = ?'

    for (const { field, value, operator = 'eq', format } of filters) {
      const path = fieldPath(field)
      const comparison = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[operator]

      if (format && typeof value === 'string') {
        matching += ` AND json_type(document, ?) = 'text'
          AND ${timestamp('json_extract(document, ?)', format)} ${comparison} ${timestamp('?', format)}`
        values.push(path, path, value)
      } else if (operator === 'eq') {
        // Compare JSON text so true, 1 and "1" remain distinct.
        matching += ' AND document -> ? = ?'
        values.push(path, JSON.stringify(value))
      } else if (operator === 'ne') {
        const types =
          typeof value === 'number' ? "'integer','real'" : typeof value === 'boolean' ? "'true','false'" : "'text'"

        matching += ` AND json_type(document, ?) IN (${types}) AND document -> ? <> ?`
        values.push(path, path, JSON.stringify(value))
      } else {
        if (typeof value !== 'number') throw new InputValidationError(422, 'invalid list page')
        // Decode both JSON numbers alike. Binding a large integer directly as a double can shift an inclusive bound.
        matching += ` AND json_type(document, ?) IN ('integer','real')
          AND json_extract(document, ?) ${comparison} json_extract(?, '$')`
        values.push(path, path, JSON.stringify(value))
      }
    }

    const order = sort.map(({ descending }) => `json_extract(document, ?) ${descending ? 'DESC' : 'ASC'}, `).join('')
    const paths = sort.map(({ field }) => fieldPath(field))

    return query(() =>
      db.transaction(() => {
        const rows = db
          .query<StoredRow, (string | number)[]>(`SELECT document ${matching} ORDER BY ${order}rowid LIMIT ? OFFSET ?`)
          .all(...values, ...paths, limit, offset)
        const count = db.query<{ total: number }, string[]>(`SELECT count(*) AS total ${matching}`).get(...values)

        return { records: rows.map((row) => JSON.parse(row.document)), total: count?.total ?? 0 }
      })(),
    )
  }

  /** Compare and replace in one statement so a stale writer cannot overwrite a newer document. */
  readonly update: GenericOperations['update'] = async (collection, next, expected) => {
    const db = this.#connection()
    const { id, document } = serialize(db, next)
    const result = query(() =>
      db
        .query(`UPDATE fine_records SET document = ?
            WHERE collection = ? AND owner = ? AND id = ? AND document = ?`)
        .run(document, identifier(collection), this.#owner, id, serialize(db, expected).document),
    )

    return result.changes > 0
  }

  /** Remove a record only from this scope. */
  readonly delete: GenericOperations['delete'] = async (collection, id) => {
    const db = this.#connection()
    const result = query(() =>
      db
        .query('DELETE FROM fine_records WHERE collection = ? AND owner = ? AND id = ?')
        .run(identifier(collection), this.#owner, identifier(id)),
    )

    return result.changes > 0
  }
}
