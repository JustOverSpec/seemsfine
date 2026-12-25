import { z } from 'zod'

import type { ListFilter, ListSort, QueryParams } from '#models'
import { InputValidationError } from '#errors'
import { PaginationParams } from '#models'

type JsonSchema = z.core.JSONSchema.BaseSchema

/** The stored type of each field a list can filter and sort by. A Map is safe to search for a name like `__proto__`. */
export type ComparableFields = Map<string, 'string' | 'number' | 'boolean'>

const jsonNumber = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/

/** The JSON types a schema's output can have, with `unknown` for any part that does not say. */
function jsonTypes({ anyOf, oneOf, type }: JsonSchema): string[] {
  const options = anyOf ?? oneOf

  if (options) return options.flatMap(jsonTypes)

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
export function comparableFields(model: z.ZodObject, queryFields: ReadonlySet<string>) {
  const fields: ComparableFields = new Map()

  // Without the app's metadata, which can replace a type, or move it into a definition when it gives an ID.
  const options = { io: 'output', unrepresentable: 'any', metadata: z.registry<z.core.GlobalMeta>() } as const

  for (const [field, schema] of Object.entries(model.shape)) {
    if (!queryFields.has(field) || !isPlainName(field)) continue

    try {
      const types = new Set(jsonTypes(z.toJSONSchema(schema, options)))

      types.delete('null')

      const [type] = types

      if (types.size === 1 && (type === 'string' || type === 'number' || type === 'boolean')) fields.set(field, type)
    } catch {
      // Zod runs the app's default functions here, and one that throws must not stop the other fields from listing.
    }
  }

  return fields
}

/** Reads a filter's text as its field's type, or returns undefined if it is not a value of that type. */
function filterValue(type: 'string' | 'number' | 'boolean', text: string) {
  if (type === 'string') return text
  if (type === 'boolean') return text === 'true' || (text === 'false' ? false : undefined)

  // A number too large to hold becomes infinite.
  return jsonNumber.test(text) && Number.isFinite(Number(text)) ? Number(text) : undefined
}

/** Parse one level of named relationships before the controller reads any primary records. */
export function readIncludes<T extends { target: { outputValidator: z.ZodObject } }>(
  query: URLSearchParams,
  available: ReadonlyMap<string, T>,
) {
  const names = query.getAll('include')

  if (names.length > 1) throw new InputValidationError(422, 'repeated query parameter', 'include')

  const requested = new Map<string, T & { fields?: Set<string> }>()

  for (const name of names[0] ? names[0].split(',') : []) {
    const link = available.get(name)

    if (!link) throw new InputValidationError(422, 'unknown relationship', 'include')
    requested.set(name, { ...link })
  }

  for (const name of query.keys()) {
    if (name.startsWith('include[')) throw new InputValidationError(422, 'unsupported query parameter', name)
    if (!name.startsWith('fields[')) continue
    const alias = /^fields\[(.+)\]$/.exec(name)?.[1] ?? ''
    const link = requested.get(alias)

    if (!link) throw new InputValidationError(422, 'unsupported query parameter', name)
    link.fields = readFieldset(query, link.target.outputValidator, name)
  }

  return requested
}

/** An absent fieldset keeps the full response. An empty one keeps only the ID. */
export function readFieldset(query: URLSearchParams, output: z.ZodObject, name = 'fields') {
  const values = query.getAll(name)
  const text = values[0]

  if (values.length > 1) throw new InputValidationError(422, 'repeated query parameter', name)
  if (text === undefined) return undefined

  const fields = new Set(text ? text.split(',') : [])

  for (const field of fields) {
    if (!field || !Object.hasOwn(output.shape, field)) throw new InputValidationError(422, 'invalid fieldset', name)
  }
  if (Object.hasOwn(output.shape, 'id')) fields.add('id')

  return fields
}

/** Reads the fields to sort by. Naming each only once also keeps the number of terms within what SQLite accepts. */
function sortTerms(text: string, fields: ComparableFields): ListSort[] {
  const seen = new Set<string>()

  return text.split(',').map((term) => {
    const descending = term.startsWith('-')
    const field = descending ? term.slice(1) : term

    if (!fields.has(field) || seen.has(field)) {
      throw new InputValidationError(422, 'sort must list supported fields, each only once', 'sort')
    }
    seen.add(field)

    return { field, descending }
  })
}

/**
 * Reads the page, filters and sort a query asks for. JSON:API reserves the names `page`, `filter` and `sort`, alone or
 * before a bracket, so an unsupported one is an error: ignoring it would answer a different question.
 * Other names belong to the app.
 */
export function readListQuery(query: URLSearchParams, fields: ComparableFields): QueryParams {
  const params = new Map<string, string | undefined>()
  const filters: ListFilter[] = []
  let sort: ListSort[] = []

  // Mark duplicates with undefined to reject them at their first position, before checking their value.
  for (const [name, text] of query) {
    if (/^(page|filter|sort)($|\[)/.test(name)) params.set(name, params.has(name) ? undefined : text)
  }

  for (const [name, text] of params) {
    if (text === undefined) throw new InputValidationError(422, 'repeated query parameter', name)
    if (name === 'page[number]' || name === 'page[size]') continue

    if (name === 'sort') {
      sort = sortTerms(text, fields)
      continue
    }

    const field = /^filter\[(.*)\]$/.exec(name)?.[1] ?? ''
    const type = fields.get(field)

    if (!type) throw new InputValidationError(422, 'unsupported query parameter', name)

    const value = filterValue(type, text)

    if (value === undefined) throw new InputValidationError(422, 'invalid filter value', name)

    filters.push({ field, value })
  }

  const page = { number: params.get('page[number]'), size: params.get('page[size]') }
  const result = PaginationParams.safeParse({ page })

  if (!result.success) {
    const field = result.error.issues[0]?.path[1]

    throw new InputValidationError(422, 'invalid page', `page[${String(field)}]`)
  }

  return { page: result.data.page, filters, sort }
}
