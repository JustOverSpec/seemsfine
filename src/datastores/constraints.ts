import { z } from 'zod'

import type { Datastore } from './contract.ts'

/** A wrapper may override a nested mark. For a transform prefer the stored output's mark. */
function uniqueMark(schema: z.core.$ZodType): boolean | undefined {
  const mark = z.globalRegistry.get(schema)?.constraints?.unique

  if (mark !== undefined) return mark

  const { def } = (schema as z.core.$ZodTypes)._zod

  if (def.type === 'pipe') return uniqueMark(def.out) ?? uniqueMark(def.in)

  return 'innerType' in def ? uniqueMark(def.innerType) : undefined
}

/** Apply each resource's unique fields, including an empty list to remove obsolete constraints. */
export async function ensureConstraints(datastore: Datastore, resources: ReadonlyMap<string, z.ZodObject>) {
  for (const [name, model] of resources) {
    const fields = Object.entries(model.shape).flatMap(([field, schema]) => (uniqueMark(schema) ? [field] : []))

    await datastore.enforceUnique(name, fields)
  }
}
