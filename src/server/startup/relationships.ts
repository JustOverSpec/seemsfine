import { z } from 'zod'

import type { Relationship } from '#datastores'
import type { CollectionOptions, Reference } from '../../collections/collection.ts'
import { Collection } from '../../collections/collection.ts'
import { apiIdentifierValidator } from '../../collections/validators.ts'
import { isReadOnly } from '../../models/resource.ts'

/**
 * Resolve parent links and references into datastore rules and a separate set of inclusion aliases.
 * A hidden foreign key must still prevent a broken link. Expanding it could disclose the related record,
 * so only visible fields can supply inclusion aliases.
 */
export async function resolveRelationships(
  source: Collection,
  parentOptions: CollectionOptions['parent'],
  collections: ReadonlyMap<string, Collection>,
  inclusions: Collection['inclusions'],
) {
  const rules: Relationship[] = []
  const aliases = new Set<string>()

  inclusions.clear()

  /**
   * Require the exact registered target so the link uses the same collection as its GET route.
   * Track optional and nullable wrappers separately. A missing key can be legal even when writing null
   * would fail, so setNull must also pass the original field's refinements.
   *
   * A cascade deletes records in the collection that holds the link. Check that collection's opt-in
   * because a cascade reaches those records without going through their DELETE route.
   */
  const resolve = async (field: string, reference: Reference, parent: boolean) => {
    const options = reference instanceof Collection ? { collection: reference } : reference
    const { collection: target, onDelete = 'restrict' } = options ?? {}
    const message = `Invalid relationship ${source.name}.${field}`
    const shape: z.ZodRawShape = source.schema.shape

    if (!(target instanceof Collection)) throw new TypeError(`${message}: expected a collection`)
    if (collections.get(target.name) !== target) throw new TypeError(`${message}: unregistered target ${target.name}`)
    if (!parent && field === source.parentIdField) throw new TypeError(`${message}: already managed by the parent`)
    if (!Object.hasOwn(shape, field) || isReadOnly(shape, field))
      throw new TypeError(`${message}: expected a writable application field`)

    const declared = shape[field]
    let schema = declared
    let required = true
    let nullable = false

    while (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
      if (schema instanceof z.ZodOptional) required = false
      else nullable = true
      schema = schema.unwrap()
    }
    if (!(schema instanceof z.ZodUUID || (schema instanceof z.ZodString && schema.format === 'uuid')))
      throw new TypeError(`${message}: expected a UUID`)

    // Check both the schema and its checks because either can require a UUID version incompatible with generated IDs.
    for (const check of [schema, ...(schema.def.checks ?? [])]) {
      if (check instanceof z.ZodUUID && check._zod.def.version && check._zod.def.version !== 'v4')
        throw new TypeError(`${message}: managed IDs are UUID version 4`)
    }
    if (parent && (!required || nullable)) throw new TypeError(`${message}: the parent ID is required`)
    if (onDelete !== 'restrict' && onDelete !== 'cascade' && !(onDelete === 'setNull' && nullable))
      throw new TypeError(`${message}: invalid onDelete policy`)
    if (onDelete === 'cascade' && !source.deletable)
      throw new TypeError(`${message}: cascade requires deletable: true on ${source.name}`)
    if (onDelete === 'setNull' && (!declared || !(await z.safeParseAsync(declared, null)).success))
      throw new TypeError(`${message}: setNull requires a field that accepts null`)
    const { as: alias = field.replace(/Id$/, '') } = options

    // An inclusion becomes a property on the response, so its alias must never overwrite another field.
    if (
      !apiIdentifierValidator.safeParse(alias).success ||
      Object.hasOwn(Object.prototype, alias) ||
      Object.hasOwn(shape, alias) ||
      aliases.has(alias)
    ) {
      throw new TypeError(`${message}: invalid or conflicting inclusion name`)
    }
    aliases.add(alias)
    if (source.visibleFields.has(field)) inclusions.set(alias, { field, target })
    rules.push({ field, target: target.name, onDelete, required, nullable, parent })
  }

  if (parentOptions && source.parentIdField) await resolve(source.parentIdField, parentOptions, true)

  for (const [field, reference] of Object.entries(source.references)) await resolve(field, reference, false)

  return rules
}

/**
 * Resolve every reachable link before installing any datastore rules. Collections can refer to targets
 * registered later, so the full registry must be available before checking for missing targets or cycles.
 * Offline descriptions collect aliases separately to leave the running server's inclusion maps untouched.
 */
export async function resolveGraph(
  collections: ReadonlyMap<string, Collection>,
  snapshots?: Map<string, Collection['inclusions']>,
) {
  const graph = new Map<string, Relationship[]>()
  const visiting = new Set<string>()

  /**
   * Keep a collection on the active path until all its targets have been checked. Following a link back
   * to an active collection closes a cycle. Two branches that reach the same completed target can safely
   * reuse its rules.
   */
  const visit = async (collection: Collection): Promise<void> => {
    const { name } = collection

    if (graph.has(name)) return
    if (visiting.has(name)) throw new TypeError(`Relationship cycle at ${name}`)
    visiting.add(name)
    const inclusions = snapshots ? new Map() : collection.inclusions
    const rules = await collection.relationships(collections, inclusions)

    snapshots?.set(name, inclusions)

    for (const rule of rules) {
      const target = collections.get(rule.target)

      if (target) await visit(target)
    }

    visiting.delete(name)
    graph.set(name, rules)
  }

  for (const collection of collections.values()) await visit(collection)

  return graph
}
