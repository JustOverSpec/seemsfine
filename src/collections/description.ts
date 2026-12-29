import { z } from 'zod'

import type { Relationship } from '#datastores'
import type { UniqueConstraint } from '#models'
import type { Collection } from './collection.ts'
import type { FieldType } from './query-fields.ts'
import { uniqueConstraints } from './constraints.ts'

type JsonSchema = z.core.JSONSchema.BaseSchema

export type CollectionDescription = {
  name: string
  path: string
  deletable: boolean
  create: JsonSchema
  update: JsonSchema
  output: JsonSchema
  queryFields: Record<string, FieldType>
  relationships: (Relationship & { alias?: string })[]
  uniqueConstraints: (string | UniqueConstraint)[]
}

/**
 * Choose the schema direction because a default can make a field optional only on input. Leave values
 * that JSON Schema cannot express unconstrained so clients can discover the rest of the collection.
 */
export function describeSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    /** Omit raw constraint annotations so clients see only the rules resolved for this collection. */
    override({ jsonSchema }) {
      delete jsonSchema.constraints
    },
  })

  // Copy enumerable JSON only, since Zod also attaches a non-enumerable validator that closes over the model.
  return { ...json }
}

/**
 * Build a snapshot that tools can edit without changing the collection. Keep every relationship for
 * integrity checks, but expose an inclusion alias only when the output permits expanding that link.
 *
 * PATCH leaves omitted top-level fields untouched. A shared schema can also appear inside a supplied
 * object, where its defaults still apply. Remove the default at the top-level use and keep the shared
 * definition intact for nested uses.
 */
export function describeCollection(
  collection: Collection,
  rules: Relationship[] = [],
  inclusions: Collection['inclusions'] = collection.inclusions,
): CollectionDescription {
  const aliases = new Map(Array.from(inclusions, ([alias, { field }]) => [field, alias]))
  const update = describeSchema(collection.updateInputValidator, 'input')
  const { schema, visibleFields } = collection
  const fields = Object.entries(schema.shape)

  // Reuse the original root for recursive references when possible. Loose models and omissions need a
  // strict top level. Keep nested schemas intact and avoid pick(), which rejects refined models.
  let output: z.ZodObject = schema

  if (fields.length !== visibleFields.size || schema.def.catchall) {
    const { id: _, ...metadata } = schema.meta() ?? {}
    const visible = fields.filter(([name]) => visibleFields.has(name))

    output = z.strictObject(Object.fromEntries(visible)).meta(metadata)
  }

  for (const [name, field] of Object.entries(update.properties ?? {})) {
    if (typeof field !== 'object') continue
    delete field.default
    if (!field.$ref?.startsWith('#/$defs/')) continue
    const key = field.$ref.slice('#/$defs/'.length).replaceAll('~1', '/').replaceAll('~0', '~')
    const shared = update.$defs?.[key]

    // Keep annotations from this reference when inlining the definition so field descriptions survive.
    if (update.properties && typeof shared === 'object' && 'default' in shared) {
      const { default: _, ...schema } = shared
      const { $ref, ...annotations } = field

      update.properties[name] = { ...schema, ...annotations }
    }
  }

  return {
    name: collection.name,
    path: collection.path,
    deletable: collection.deletable,
    create: describeSchema(collection.createInputValidator, 'input'),
    update,
    output: describeSchema(output, 'output'),
    queryFields: Object.fromEntries(collection.comparableFields),
    relationships: rules.map((rule) => {
      const alias = aliases.get(rule.field)

      return alias ? { ...rule, alias } : { ...rule }
    }),
    uniqueConstraints: structuredClone(uniqueConstraints(collection)),
  }
}
