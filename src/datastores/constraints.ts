import { z } from 'zod'

import type { ResourceFieldConstraints } from '#models'
import type { Datastore } from './datastore.ts'
import { UniqueConstraint, UniqueOptions } from '#models'

/** A wrapper may override a nested mark. For a transform prefer the stored output's mark. */
function resolveUniqueConstraint(schema: z.core.$ZodType): ResourceFieldConstraints['unique'] {
  const mark = z.globalRegistry.get(schema)?.constraints?.unique

  if (mark !== undefined) return mark

  const { def } = (schema as z.core.$ZodTypes)._zod

  if (def.type === 'pipe') return resolveUniqueConstraint(def.out) ?? resolveUniqueConstraint(def.in)

  return 'innerType' in def ? resolveUniqueConstraint(def.innerType) : undefined
}

/** Validate direct datastore calls before changing any indexes. */
export function validateUnique(constraints: readonly (string | UniqueConstraint)[]) {
  if (!Array.isArray(constraints)) throw new TypeError('Expected an array of unique constraints')
  const names = new Set<string>()

  for (const rule of constraints) {
    if (typeof rule === 'string') continue
    if (!UniqueConstraint.safeParse(rule).success) throw new TypeError('Invalid unique constraint')
    if (new Set(rule.fields).size !== rule.fields.length) throw new TypeError('Unique fields must be distinct')
    if (rule.name !== undefined) {
      if (names.has(rule.name)) throw new TypeError('Expected a distinct constraint name')
      names.add(rule.name)
    }
  }
}

/** Apply each resource's unique rules, including an empty list to remove obsolete constraints. */
export async function enforceUniqueConstraints(
  datastore: Datastore,
  collections: ReadonlyMap<string, { schema: z.ZodObject }>,
) {
  for (const [name, { schema: model }] of collections) {
    const fields: (string | UniqueConstraint)[] = []

    for (const [field, schema] of Object.entries(model.shape)) {
      const mark = resolveUniqueConstraint(schema)

      if (mark === undefined || mark === false) continue
      if (mark !== true && !UniqueOptions.safeParse(mark).success)
        throw new TypeError(`Invalid unique options for ${field}`)
      fields.push(mark === true ? field : { ...mark, fields: [field] })
    }

    const { compoundUnique = [] } = model.meta()?.constraints ?? {}

    if (!Array.isArray(compoundUnique)) throw new TypeError('Expected an array of compound constraints')

    for (const group of compoundUnique) {
      if (group.fields.length < 2) throw new TypeError('A compound constraint requires at least two fields')
      fields.push(group)
    }

    for (const rule of fields) {
      if (typeof rule === 'string') continue

      for (const key of [...rule.fields, ...Object.keys(rule.where ?? {})]) {
        if (!Object.hasOwn(model.shape, key))
          throw new TypeError(`Unknown field in unique constraint for ${name}: ${key}`)
      }
    }

    await datastore.enforceUnique(name, fields)
  }
}
