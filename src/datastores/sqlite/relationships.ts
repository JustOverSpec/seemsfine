import type { Database } from 'bun:sqlite'

import { ConstraintViolationError } from '#errors'
import { Relationship } from '../contract.ts'
import { encodeName, fieldPath, identifier, query, sqlText } from './records.ts'

/** Use the same predicate on existing rows and incoming writes. SQLite can coerce numeric IDs to text. */
function invalidTarget(rule: Relationship) {
  const path = sqlText(fieldPath(rule.field))
  const type = `json_type(NEW.document, ${path})`
  const checks = []

  if (!rule.required) checks.push(`${type} IS NOT NULL`)
  if (rule.nullable) checks.push(`${type} IS NOT 'null'`)
  checks.push(`NOT EXISTS (
    SELECT 1 FROM fine_records AS target
    WHERE target.collection = ${sqlText(identifier(rule.target))} AND target.owner = NEW.owner
      AND ${type} = 'text' AND target.id = NEW.document ->> ${path}
  )`)

  return checks.join(' AND ')
}

/**
 * Read the whole cascade before any action can remove a restricting row. SQLite can fire sibling
 * triggers in either order. Persist the edges so every connection sees the same graph even when
 * only some source collections are reconfigured. UNION visits each reachable record once.
 */
function prepareDeleteGuard(db: Database) {
  db.run(`CREATE TABLE IF NOT EXISTS fine_relationships (
    target TEXT NOT NULL,
    source TEXT NOT NULL,
    path TEXT NOT NULL,
    policy TEXT NOT NULL,
    PRIMARY KEY (target, source, path)
  ) STRICT`)
  db.run(`CREATE TRIGGER IF NOT EXISTS fine_restrict BEFORE DELETE ON fine_records
    WHEN EXISTS (SELECT 1 FROM fine_relationships WHERE target = OLD.collection)
    BEGIN
      SELECT RAISE(ABORT, 'fine_relationship_conflict') WHERE EXISTS (
        WITH RECURSIVE pending(collection, id, blocked) AS (
          VALUES (OLD.collection, OLD.id, 0)
          UNION
          SELECT child.collection, child.id, link.policy = 'restrict'
          FROM pending
          JOIN fine_relationships AS link ON link.target = pending.collection
          JOIN fine_records AS child ON child.collection = link.source AND child.owner = OLD.owner
          WHERE NOT pending.blocked AND child.document ->> link.path = pending.id
        )
        SELECT 1 FROM pending WHERE blocked
      );
    END`)
}

/** Cascade first, then clear every matching nullable link on each remaining record in one write. */
function deleteTriggers(source: string, prefix: string, rules: readonly Relationship[]) {
  const triggers = []

  for (const [target, links] of Map.groupBy(rules, (rule) => rule.target)) {
    const name = `${prefix}delete_${encodeName(target)}`
    const when = `DELETE ON fine_records WHEN OLD.collection = ${sqlText(target)}`
    const actions = []

    for (const policy of ['cascade', 'setNull']) {
      const paths = links.filter((rule) => rule.onDelete === policy).map((rule) => sqlText(fieldPath(rule.field)))

      if (!paths.length) continue
      const matches = paths.map((path) => `document ->> ${path} = OLD.id`).join(' OR ')
      const where = `collection = ${sqlText(source)} AND owner = OLD.owner AND (${matches})`

      if (policy === 'cascade') {
        actions.push(`DELETE FROM fine_records WHERE ${where};`)
      } else {
        const changes = paths.map((path) => `${path}, NULLIF(document ->> ${path}, OLD.id)`)

        actions.push(`UPDATE fine_records SET document = json_replace(document, ${changes.join(', ')},
          '$.updatedAt', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) WHERE ${where};`)
      }
    }

    if (actions.length) triggers.push(`CREATE TRIGGER ${name} AFTER ${when} BEGIN ${actions.join(' ')} END`)
  }

  return triggers
}

/** Each managed collection owns its outgoing rules, including the triggers that run on its targets. */
function definitions(source: string, input: readonly Relationship[]) {
  const prefix = `fine_links_${encodeName(identifier(source))}_`
  const validated = Relationship.array().safeParse(input)

  if (
    !validated.success ||
    new Set(validated.data.map((rule) => rule.field)).size !== validated.data.length ||
    validated.data.filter((rule) => rule.parent).length > 1
  ) {
    throw new TypeError(`Invalid relationships for ${source}`)
  }
  const rules = validated.data
  const checks = rules.map(invalidTarget).join(' OR ')
  const triggers = new Set(deleteTriggers(source, prefix, rules))

  for (const { field, parent } of rules) {
    if (!parent) continue
    const path = sqlText(fieldPath(field))

    triggers.add(`CREATE TRIGGER ${prefix}parent BEFORE UPDATE ON fine_records
      WHEN NEW.collection = ${sqlText(source)} AND OLD.document -> ${path} IS NOT NEW.document -> ${path}
      BEGIN SELECT RAISE(ABORT, 'fine_relationship_conflict'); END`)
  }

  if (checks) {
    // A cascading delete may still be clearing a second link on the same row. Only changed links need a new lookup.
    const updates = rules.map((rule) => {
      const path = sqlText(fieldPath(rule.field))

      return `OLD.document -> ${path} IS NOT NEW.document -> ${path} AND ${invalidTarget(rule)}`
    })

    triggers.add(`CREATE TRIGGER ${prefix}insert BEFORE INSERT ON fine_records
      WHEN NEW.collection = ${sqlText(source)} AND (${checks})
      BEGIN SELECT RAISE(ABORT, 'fine_missing_target'); END`)
    triggers.add(`CREATE TRIGGER ${prefix}update BEFORE UPDATE ON fine_records
      WHEN NEW.collection = ${sqlText(source)} AND (${updates.join(' OR ')})
      BEGIN SELECT RAISE(ABORT, 'fine_missing_target'); END`)
  }

  return { source, prefix, checks, triggers, rules }
}

/** Skip unchanged schemas. Recheck under a single write lock before replacing any relationship rules. */
export function enforceRelationships(db: Database, collections: ReadonlyMap<string, readonly Relationship[]>) {
  const wanted = Array.from(collections, ([source, rules]) => definitions(source, rules))

  query(() => {
    const current = db.query<{ name: string; sql: string }, [string]>(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = 'fine_records' AND instr(name, ?) = 1",
    )

    /** Compare complete definitions so changing a policy also updates an existing trigger. */
    function changes() {
      return wanted.flatMap(({ source, prefix, triggers, checks, rules }) => {
        const installed = current.all(prefix)

        if (installed.length === triggers.size && installed.every(({ sql }) => triggers.has(sql))) return []

        return [{ source, triggers, checks, installed, rules }]
      })
    }

    if (!changes().length) return

    db.transaction(() => {
      prepareDeleteGuard(db)

      for (const { source, triggers, checks, installed, rules } of changes()) {
        if (
          checks &&
          db.query(`SELECT 1 FROM fine_records AS NEW WHERE collection = ? AND (${checks}) LIMIT 1`).get(source)
        ) {
          throw new ConstraintViolationError(409, `Invalid existing relationship in ${source}`)
        }

        db.query('DELETE FROM fine_relationships WHERE source = ?').run(source)

        for (const { target, field, onDelete } of rules) {
          if (onDelete === 'setNull') continue
          db.query('INSERT INTO fine_relationships (target, source, path, policy) VALUES (?, ?, ?, ?)').run(
            target,
            source,
            fieldPath(field),
            onDelete,
          )
        }

        for (const { name } of installed) db.run(`DROP TRIGGER "${name.replaceAll('"', '""')}"`)

        for (const sql of triggers) db.run(sql)
      }
    }).immediate()
  })
}
