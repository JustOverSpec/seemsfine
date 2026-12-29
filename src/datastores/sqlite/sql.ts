import { SQLiteError } from 'bun:sqlite'

import { ConstraintViolationError, QueryError, RecordNotFoundError, UniqueViolationError } from '#errors'
import { isIdentifier } from '../datastore.ts'

/** Reject identifiers that SQLite text bindings could alter so lookups cannot match a different key. */
export function validateIdentifier(value: string) {
  if (!isIdentifier(value)) {
    throw new TypeError('Expected a nonblank, well-formed identifier without NUL')
  }

  return value
}

/** A quoted path treats dots, brackets and quotes as part of one literal top-level field. */
export function buildFieldPath(field: string) {
  return `$.${JSON.stringify(field)}`
}

/** Encode each name separately so a prefix selects the indexes or triggers for exactly one collection. */
export function encodeName(name: string) {
  return Buffer.from(JSON.stringify(name)).toString('hex')
}

/** Index and trigger definitions cannot bind parameters. Quote each literal, including the JSON field path. */
export function quoteSqlText(text: string) {
  return `'${text.replaceAll("'", "''")}'`
}

/**
 * Translate known SQLite failures into public errors without exposing stored values. Relationship
 * triggers supply fixed messages. A unique expression index carries the encoded constraint name or
 * field list between the collection prefix and the optional definition hash.
 *
 * Keep unrecognized SQLite errors as causes for server diagnostics. Application errors raised
 * inside a transaction already have their own meaning and must pass through unchanged.
 */
export function query<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (!(error instanceof SQLiteError)) throw error

    if (error.code === 'SQLITE_CONSTRAINT_TRIGGER') {
      if (error.message === 'fine_missing_target') throw new RecordNotFoundError()
      if (error.message === 'fine_relationship_conflict')
        throw new ConstraintViolationError(409, 'relationship conflict')
    }
    if (error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') throw new UniqueViolationError(409, 'uniqueness violation', 'id')

    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const match = error.message.match(/index 'fine_unique_[0-9a-f]+_([0-9a-f]+)(?:_[0-9a-f]+)?'$/)

      if (match?.[1]) {
        const detail = JSON.parse(Buffer.from(match[1], 'hex').toString())

        throw new UniqueViolationError(409, 'uniqueness violation', detail)
      }
    }

    const failure = new QueryError()

    failure.cause = error

    throw failure
  }
}
