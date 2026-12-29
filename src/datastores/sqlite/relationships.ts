import type { Database } from 'bun:sqlite'

import { ConstraintViolationError } from '#errors'
import { Relationship } from '../datastore.ts'
import { buildFieldPath, encodeName, query, quoteSqlText, validateIdentifier } from './sql.ts'

/**
 * Build the condition that identifies a broken link. SQLite's json_type returns SQL NULL for a
 * missing field and the text 'null' for an explicit JSON null. Exempt those cases independently
 * so an optional field can still reject null and a required field can still allow it.
 *
 * A link must resolve to a text ID under the same owner. New or reassigned links also require
 * an enabled target. Old records may lack the flag, and disabling a target must leave existing
 * links valid when the application reinstalls its rules.
 */
function buildInvalidTargetPredicate(rule: Relationship, usage: 'existing' | 'write') {
  const path = quoteSqlText(buildFieldPath(rule.field))
  const type = `json_type(NEW.document, ${path})`
  const checks = []

  if (!rule.required) checks.push(`${type} IS NOT NULL`)
  if (rule.nullable) checks.push(`${type} IS NOT 'null'`)
  checks.push(`NOT EXISTS (
    SELECT 1 FROM fine_records AS target
    WHERE target.collection = ${quoteSqlText(validateIdentifier(rule.target))} AND target.owner = NEW.owner
      AND ${type} = 'text' AND target.id = NEW.document ->> ${path}
      ${usage === 'write' ? "AND coalesce(json_type(target.document, '$.enabled'), 'true') = 'true'" : ''}
  )`)

  return checks.join(' AND ')
}

/**
 * Check the whole cascade before SQLite runs any deletion actions. For example, deleting a salon
 * might cascade to both bookings and payments, while each payment protects its booking. Deleting
 * payments first would hide the restriction and make the result depend on sibling trigger order.
 *
 * Start at the requested row and follow cascades within its owner. A restrict edge marks a blocked
 * row and stops that branch. UNION deduplicates each collection, ID and blocked state so cycles end
 * and a row reached by both policies still blocks the delete. Clearing a nullable link leaves its
 * row alive, so setNull edges stay out of this search.
 *
 * Persist the edges so every connection sees the same graph when only some sources are reconfigured.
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

/**
 * Group actions for each source and target in one trigger so a cascade runs before any setNull
 * updates for that pair. A row that matches both policies disappears without an intermediate write.
 *
 * One surviving row can hold several links to the same collection. NULLIF clears just the IDs that
 * matched the deleted row. json_replace leaves absent optional fields absent and updates all matching
 * links together so the row never passes through a partially cleared state.
 */
function buildDeleteTriggers(source: string, prefix: string, rules: readonly Relationship[]) {
  const triggers = []

  for (const [target, links] of Map.groupBy(rules, (rule) => rule.target)) {
    const name = `${prefix}delete_${encodeName(target)}`
    const when = `DELETE ON fine_records WHEN OLD.collection = ${quoteSqlText(target)}`
    const actions = []

    for (const policy of ['cascade', 'setNull']) {
      const paths = links
        .filter((rule) => rule.onDelete === policy)
        .map((rule) => quoteSqlText(buildFieldPath(rule.field)))

      if (!paths.length) continue
      const matches = paths.map((path) => `document ->> ${path} = OLD.id`).join(' OR ')
      const where = `collection = ${quoteSqlText(source)} AND owner = OLD.owner AND (${matches})`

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

/**
 * Name triggers after the collection declaring the links so replacing its rules leaves other sources
 * intact. Check that stored links still resolve during installation. Require an enabled target only
 * when inserting or changing a link so unrelated writes can preserve links to disabled records.
 *
 * A parent ID determines which route owns the record. Reject any change to that ID even when the
 * proposed parent exists. Ordinary references can move as long as the new target is available.
 */
function buildRelationshipDefinitions(source: string, input: readonly Relationship[]) {
  const prefix = `fine_links_${encodeName(validateIdentifier(source))}_`
  const { success, data: rules } = Relationship.array().safeParse(input)

  if (
    !success ||
    new Set(rules.map((rule) => rule.field)).size !== rules.length ||
    rules.filter((rule) => rule.parent).length > 1
  ) {
    throw new TypeError(`Invalid relationships for ${source}`)
  }
  const checks = rules.map((rule) => buildInvalidTargetPredicate(rule, 'existing')).join(' OR ')
  const triggers = new Set(buildDeleteTriggers(source, prefix, rules))
  const parent = rules.find((rule) => rule.parent)

  if (parent) {
    const path = quoteSqlText(buildFieldPath(parent.field))

    triggers.add(`CREATE TRIGGER ${prefix}parent BEFORE UPDATE ON fine_records
      WHEN NEW.collection = ${quoteSqlText(source)} AND OLD.document -> ${path} IS NOT NEW.document -> ${path}
      BEGIN SELECT RAISE(ABORT, 'fine_relationship_conflict'); END`)
  }

  if (checks) {
    // Check only changed links so disabled targets and pending cascades cannot invalidate unrelated updates.
    const inserts = rules.map((rule) => buildInvalidTargetPredicate(rule, 'write'))
    const updates = rules.map((rule, index) => {
      const path = quoteSqlText(buildFieldPath(rule.field))

      return `OLD.document -> ${path} IS NOT NEW.document -> ${path} AND ${inserts[index]}`
    })

    triggers.add(`CREATE TRIGGER ${prefix}insert BEFORE INSERT ON fine_records
      WHEN NEW.collection = ${quoteSqlText(source)} AND (${inserts.join(' OR ')})
      BEGIN SELECT RAISE(ABORT, 'fine_missing_target'); END`)
    triggers.add(`CREATE TRIGGER ${prefix}update BEFORE UPDATE ON fine_records
      WHEN NEW.collection = ${quoteSqlText(source)} AND (${updates.join(' OR ')})
      BEGIN SELECT RAISE(ABORT, 'fine_missing_target'); END`)
  }

  return { source, prefix, checks, triggers, rules }
}

/**
 * Skip the write lock on startup when all triggers already match. If anything differs, another
 * connection may have installed rules since the first read. Start an immediate transaction and
 * compare again before deciding which triggers to replace.
 *
 * Check existing rows, replace the delete guard's edges and install triggers in that transaction.
 * A broken link in any collection rolls back the entire change, including earlier collections.
 */
export function enforceRelationships(db: Database, collections: ReadonlyMap<string, readonly Relationship[]>) {
  const wanted = Array.from(collections, ([source, rules]) => buildRelationshipDefinitions(source, rules))

  query(() => {
    const current = db.query<{ name: string; sql: string }, [string]>(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = 'fine_records' AND instr(name, ?) = 1",
    )

    /** Compare complete definitions so changing a policy also updates an existing trigger. */
    function getRelationshipChanges() {
      return wanted.flatMap(({ source, prefix, triggers, checks, rules }) => {
        const installed = current.all(prefix)

        if (installed.length === triggers.size && installed.every(({ sql }) => triggers.has(sql))) return []

        return [{ source, triggers, checks, installed, rules }]
      })
    }

    if (!getRelationshipChanges().length) return

    db.transaction(() => {
      prepareDeleteGuard(db)

      for (const { source, triggers, checks, installed, rules } of getRelationshipChanges()) {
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
            buildFieldPath(field),
            onDelete,
          )
        }

        for (const { name } of installed) db.run(`DROP TRIGGER "${name.replaceAll('"', '""')}"`)

        for (const sql of triggers) db.run(sql)
      }
    }).immediate()
  })
}
