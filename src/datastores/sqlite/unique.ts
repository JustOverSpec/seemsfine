import type { Database } from 'bun:sqlite'

import type { UniqueConstraint } from '#models'
import { validateUnique } from '../datastore.ts'
import { buildFieldPath, encodeName, query, quoteSqlText, validateIdentifier } from './sql.ts'

// Hex preserves case in SQLite's case-insensitive index names and keeps arbitrary names out of SQL.
const uniquePrefix = 'fine_unique_'

/** An expression index stores the JSON representation, so numbers, booleans and strings remain distinct. */
export function enforceUnique(db: Database, collection: string, constraints: readonly (string | UniqueConstraint)[]) {
  validateUnique(constraints)
  const prefix = `${uniquePrefix}${encodeName(validateIdentifier(collection))}_`
  const wanted = new Map<string, string>()

  for (const constraint of constraints) {
    const {
      fields,
      name,
      caseSensitive = true,
      where,
    } = typeof constraint === 'string' ? { fields: [constraint] } : constraint
    const keys = fields.map((field) => {
      const value = `NULLIF(document -> ${quoteSqlText(buildFieldPath(field))}, 'null')`

      return caseSensitive ? value : `CASE WHEN json_type(${value}) = 'text' THEN lower(${value}) ELSE ${value} END`
    })
    const predicates = [`collection = ${quoteSqlText(collection)}`]

    for (const [field, value] of Object.entries(where ?? {})) {
      predicates.push(`document -> ${quoteSqlText(buildFieldPath(field))} = ${quoteSqlText(JSON.stringify(value))}`)
    }

    const definition = `(owner, ${keys.join(', ')}) WHERE ${predicates.join(' AND ')}`
    const detail = name ?? fields.join(', ')
    // Keep existing shorthand indexes. A changed rule must be rebuilt even when its public name stays the same.
    const suffix = typeof constraint === 'string' ? '' : `_${Bun.SHA256.hash(definition, 'hex')}`

    wanted.set(prefix + encodeName(detail) + suffix, definition)
  }

  /** Read this collection’s indexes again under the write lock so updates use the latest definitions. */
  function getCurrentIndexes() {
    const indexes = query(() =>
      db
        .query<{ name: string }, [string]>(
          "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'fine_records' AND instr(name, ?) = 1",
        )
        .all(prefix),
    )

    return new Set(indexes.map(({ name }) => name))
  }

  const current = getCurrentIndexes()

  if (current.size === wanted.size && current.isSubsetOf(wanted)) return

  query(() =>
    db
      .transaction(() => {
        const existing = getCurrentIndexes()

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
