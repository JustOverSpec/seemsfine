import { z } from 'zod'

import type { ResourceFieldConstraints, UniqueConstraint } from '#models'
import { UniqueOptions } from '#models'

/**
 * Use the outermost explicit uniqueness setting, including false. This lets an optional field override
 * a rule inherited from a shared schema. For a pipeline, the output describes the stored value, so only
 * consult the input when the output leaves uniqueness unspecified.
 */
function resolveUniqueConstraint(schema: z.core.$ZodType): ResourceFieldConstraints['unique'] {
  const mark = z.globalRegistry.get(schema)?.constraints?.unique

  if (mark !== undefined) return mark

  const { def } = (schema as z.core.$ZodTypes)._zod

  if (def.type === 'pipe') return resolveUniqueConstraint(def.out) ?? resolveUniqueConstraint(def.in)

  return 'innerType' in def ? resolveUniqueConstraint(def.innerType) : undefined
}

/**
 * Collect field and compound rules before installing indexes. A conditional rule depends on both the
 * indexed fields and the fields in its predicate. Reject a misspelling in either place because an unknown
 * condition could leave records outside the intended uniqueness check.
 */
export function uniqueConstraints({ name, schema: model }: { name: string; schema: z.ZodObject }) {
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

  return fields
}
