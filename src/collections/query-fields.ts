import { z } from 'zod'

import type { ListFilter } from '#datastores'

type JsonSchema = z.core.JSONSchema.BaseSchema

/** The stored type of each field a list can filter and sort by. A Map is safe to search for a name like `__proto__`. */
export type FieldType = 'string' | 'number' | 'boolean' | NonNullable<ListFilter['format']>

export type ComparableFields = ReadonlyMap<string, FieldType>

/** Keep ordinary strings equality-only, even when their contents resemble an ISO date. */
export function isTemporal(format: unknown): format is NonNullable<ListFilter['format']> {
  return format === 'date' || format === 'time' || format === 'datetime'
}

/** The JSON types a schema's output can have, with `unknown` for any part that does not say. */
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
 * Finds the fields a list can filter and sort by: those stored as only text, only numbers or only booleans, or null.
 * This reads every schema a field refers to, so call it once they all exist: Zod remembers a `z.lazy` that failed.
 */
export function comparableFields(model: z.ZodObject, queryFields: ReadonlySet<string>): ComparableFields {
  const fields = new Map<string, FieldType>()

  // Without the app's metadata, which can replace a type, or move it into a definition when it gives an ID.
  const options = { io: 'output', unrepresentable: 'any', metadata: z.registry<z.core.GlobalMeta>() } as const

  for (const [field, schema] of Object.entries(model.shape)) {
    if (!queryFields.has(field) || !isPlainName(field)) continue

    try {
      const json = z.toJSONSchema(schema, {
        ...options,
        override({ zodSchema, jsonSchema }) {
          // Zod omits the JSON Schema format for ISO times and local datetimes.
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
      // Zod runs the app's default functions here, and one that throws must not stop the other fields from listing.
    }
  }

  return fields
}
