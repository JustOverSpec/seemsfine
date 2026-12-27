import { z } from 'zod'

import type { ResourceFieldConstraints, UniqueConstraint } from '#models'
import { UniqueOptions } from '#models'

/** Honor wrapper overrides and prefer output metadata in a pipeline because uniqueness applies to stored values. */
function resolveUniqueConstraint(schema: z.core.$ZodType): ResourceFieldConstraints['unique'] {
  const mark = z.globalRegistry.get(schema)?.constraints?.unique

  if (mark !== undefined) return mark

  const { def } = (schema as z.core.$ZodTypes)._zod

  if (def.type === 'pipe') return resolveUniqueConstraint(def.out) ?? resolveUniqueConstraint(def.in)

  return 'innerType' in def ? resolveUniqueConstraint(def.innerType) : undefined
}

/** Check single and compound rules against the model so the datastore never indexes an undeclared field. */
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
