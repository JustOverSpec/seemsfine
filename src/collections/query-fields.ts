import { z } from 'zod'

import type { ListFilter } from '#datastores'

type JsonSchema = z.core.JSONSchema.BaseSchema

/** Describe stored values so query validation can distinguish ISO fields from ordinary strings. */
export type FieldType = 'string' | 'number' | 'boolean' | NonNullable<ListFilter['format']>

/** Use a map so names such as `__proto__` are looked up as ordinary model fields. */
export type ComparableFields = ReadonlyMap<string, FieldType>

/** Recognize only declared ISO formats so date-like strings alone cannot enable range filters. */
export function isTemporal(format: unknown): format is NonNullable<ListFilter['format']> {
  return format === 'date' || format === 'time' || format === 'datetime'
}

/** Collect all possible output types, including unknowns, so one ambiguous branch can rule out a comparison. */
function jsonTypes({ anyOf, oneOf, type, format }: JsonSchema): string[] {
  const options = anyOf ?? oneOf

  if (options) return options.flatMap(jsonTypes)
  if (type === 'string' && isTemporal(format)) return [format]

  return [type ?? 'unknown'].flat().map((name) => (name === 'integer' ? 'number' : name))
}

/** Exclude escaped field names that some SQLite versions cannot resolve in a JSON path. */
function isPlainName(field: string) {
  return field !== '' && JSON.stringify(field) === `"${field}"`
}

/**
 * Only compare visible model fields. A filter on an omitted field could reveal
 * its stored value through the number of matches.
 *
 * Require one interpretation for every non-null branch. A nullable date still supports date comparisons,
 * but a date mixed with ordinary strings supports only string comparisons. An unknown branch rules out
 * the field because the datastore cannot choose a comparison that works for every value.
 *
 * Wait until referenced schemas exist because Zod remembers a failed lazy lookup.
 */
export function comparableFields(model: z.ZodObject, visibleFields: ReadonlySet<string>): ComparableFields {
  const fields = new Map<string, FieldType>()

  // Ignore application metadata because it can override a type or move it into a named definition.
  const options = { io: 'output', unrepresentable: 'any', metadata: z.registry<z.core.GlobalMeta>() } as const

  for (const [field, schema] of Object.entries(model.shape)) {
    if (!visibleFields.has(field) || !isPlainName(field)) continue

    try {
      const json = z.toJSONSchema(schema, {
        ...options,
        /** Restore formats that Zod omits so ISO times and local datetimes support range filters. */
        override({ zodSchema, jsonSchema }) {
          if ('format' in zodSchema && isTemporal(zodSchema.format)) jsonSchema.format = zodSchema.format
        },
      })
      const types = new Set(jsonTypes(json))

      types.delete('null')

      const [type] = types

      if (types.size === 1 && (type === 'number' || type === 'boolean' || isTemporal(type))) fields.set(field, type)
      else if (types.size && [...types].every((item) => item === 'string' || isTemporal(item)))
        fields.set(field, 'string')
    } catch {
      // Skip this field if schema conversion runs a failing default. Other fields can still support queries.
    }
  }

  return fields
}
