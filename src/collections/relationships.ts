import { z } from 'zod'

import type { Relationship } from '#datastores'
import type { CollectionOptions, Reference } from './collection.ts'
import { Collection, isName, managedFields } from './collection.ts'

/** Send all links to storage for integrity checks, but omit hidden keys from inclusion to prevent disclosure. */
export async function resolveRelationships(
  source: Collection,
  parentOptions: CollectionOptions['parent'],
  collections: ReadonlyMap<string, Collection>,
) {
  const rules: Relationship[] = []
  const aliases = new Set<string>()

  source.inclusions.clear()

  /** Check target identity so a different collection with the same name cannot stand in for the registered one. */
  const resolve = async (field: string, reference: Reference, parent: boolean) => {
    const options = reference instanceof Collection ? { collection: reference } : reference
    const { collection: target, onDelete = 'restrict' } = options ?? {}
    const message = `Invalid relationship ${source.name}.${field}`

    if (!(target instanceof Collection)) throw new TypeError(`${message}: expected a collection`)
    if (collections.get(target.name) !== target) throw new TypeError(`${message}: unregistered target ${target.name}`)
    if (!parent && field === source.parentIdField) throw new TypeError(`${message}: already managed by the parent`)
    if (!Object.hasOwn(source.schema.shape, field) || Object.hasOwn(managedFields, field))
      throw new TypeError(`${message}: expected an application field`)

    const shape: z.ZodRawShape = source.schema.shape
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
    if (onDelete === 'setNull' && (!declared || !(await z.safeParseAsync(declared, null)).success))
      throw new TypeError(`${message}: setNull requires a field that accepts null`)
    const { as: alias = field.replace(/Id$/, '') } = options

    if (
      !isName(alias) ||
      Object.hasOwn(Object.prototype, alias) ||
      Object.hasOwn(shape, alias) ||
      Object.hasOwn(source.outputValidator.shape, alias) ||
      aliases.has(alias)
    ) {
      throw new TypeError(`${message}: invalid or conflicting inclusion name`)
    }
    aliases.add(alias)
    if (source.queryFields.has(field)) source.inclusions.set(alias, { field, target })
    rules.push({ field, target: target.name, onDelete, required, nullable, parent })
  }

  if (parentOptions && source.parentIdField) await resolve(source.parentIdField, parentOptions, true)

  for (const [field, reference] of Object.entries(source.references)) await resolve(field, reference, false)

  return rules
}

/** Validate the full graph first so one invalid link cannot leave the datastore partially configured. */
export async function resolveGraph(collections: ReadonlyMap<string, Collection>) {
  const graph = new Map<string, Relationship[]>()
  const visiting = new Set<string>()

  /** Track the active path separately from completed collections so shared targets do not look like cycles. */
  const visit = async (collection: Collection): Promise<void> => {
    const { name } = collection

    if (graph.has(name)) return
    if (visiting.has(name)) throw new TypeError(`Relationship cycle at ${name}`)
    visiting.add(name)
    const rules = await collection.relationships(collections)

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
