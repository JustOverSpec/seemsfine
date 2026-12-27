import { z } from 'zod'

import type { ListSort, QueryInput } from '#models'
import { InputValidationError } from '#errors'
import { ListFilter, PaginationParams, QueryParams } from '#models'

type JsonSchema = z.core.JSONSchema.BaseSchema

/** The stored type of each field a list can filter and sort by. A Map is safe to search for a name like `__proto__`. */
type FieldType = 'string' | 'number' | 'boolean' | NonNullable<ListFilter['format']>

export type ComparableFields = ReadonlyMap<string, FieldType>

const jsonNumber = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/

/** Keep ordinary strings equality-only, even when their contents resemble an ISO date. */
function isTemporal(format: unknown): format is NonNullable<ListFilter['format']> {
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

/** Reads a filter's text as its field's type, or returns undefined if it is not a value of that type. */
function filterValue(type: FieldType, text: string) {
  // ListFilter's number schema also rejects overflow to infinity.
  if (type === 'number') return jsonNumber.test(text) ? Number(text) : undefined
  if (type !== 'boolean') return text
  if (text === 'true') return true
  if (text === 'false') return false
}

/** A comma-separated selector can be absent or explicitly empty, but never repeated. */
function readNames(query: URLSearchParams, name: string) {
  const values = query.getAll(name)
  const text = values[0]

  if (values.length > 1) throw new InputValidationError(422, 'repeated query parameter', name)
  if (text === undefined) return undefined

  return new Set(text ? text.split(',') : [])
}

/** An absent fieldset keeps the full response. An empty one keeps only the ID. */
function readFieldset(query: URLSearchParams, output: z.ZodObject, name: string) {
  const fields = readNames(query, name)

  if (!fields) return undefined

  for (const field of fields) {
    if (!field || !Object.hasOwn(output.shape, field)) throw new InputValidationError(422, 'invalid fieldset', name)
  }
  if (Object.hasOwn(output.shape, 'id')) fields.add('id')

  return fields
}

export type Selection<T> = {
  fields?: Set<string>
  includes: Map<string, { field: string; target: T; fields?: Set<string> }>
}

/** Validate the primary fields and one level of relationships before either GET route reads any records. */
export function readSelection<T extends { outputValidator: z.ZodObject }>(
  query: URLSearchParams,
  collection: { outputValidator: z.ZodObject; inclusions: ReadonlyMap<string, { field: string; target: T }> },
): Selection<T> {
  const fields = readFieldset(query, collection.outputValidator, 'fields')
  const includes: Selection<T>['includes'] = new Map()

  for (const name of readNames(query, 'include') ?? []) {
    const link = collection.inclusions.get(name)

    if (!link) throw new InputValidationError(422, 'unknown relationship', 'include')
    includes.set(name, { ...link })
  }

  for (const name of query.keys()) {
    if (name.startsWith('include[')) throw new InputValidationError(422, 'unsupported query parameter', name)
    if (!name.startsWith('fields[')) continue
    const alias = /^fields\[(.+)\]$/.exec(name)?.[1] ?? ''
    const link = includes.get(alias)

    if (!link) throw new InputValidationError(422, 'unsupported query parameter', name)
    link.fields = readFieldset(query, link.target.outputValidator, name)
  }

  return { fields, includes }
}

/** Infer temporal formats before validating comparison operators and applying pagination defaults. */
export function resolveListQuery(input: QueryInput, fields: ComparableFields): QueryParams {
  if (Array.isArray(input?.filters)) {
    const filters = input.filters.map((filter) => {
      const type = fields.get(filter?.field)
      const format = isTemporal(type) ? type : undefined

      if (
        !type ||
        typeof filter.value !== (format ? 'string' : type) ||
        (filter.format !== undefined && filter.format !== format)
      )
        throw new InputValidationError(422, 'invalid filter')

      return format ? { ...filter, format } : filter
    })

    input = { ...input, filters }
  }
  const result = QueryParams.safeParse(input)

  if (!result.success) throw new InputValidationError(422, 'invalid list query')
  const seen = new Set<string>()

  for (const { field, operator = 'eq' } of result.data.filters) {
    const key = `${operator}:${field}`

    if (seen.has(key)) throw new InputValidationError(422, 'repeated filter', field)
    seen.add(key)
  }
  validateSort(result.data.sort, fields)

  return result.data
}

/** Naming each field only once keeps the number of terms within what SQLite accepts. */
function validateSort(sort: ListSort[], fields: ComparableFields) {
  const seen = new Set<string>()

  for (const { field } of sort) {
    if (!fields.has(field) || seen.has(field)) {
      throw new InputValidationError(422, 'sort must list supported fields, each only once', 'sort')
    }
    seen.add(field)
  }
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
      sort = text.split(',').map((term) => ({ field: term.replace(/^-/, ''), descending: term.startsWith('-') }))
      validateSort(sort, fields)
      continue
    }

    // Preserve shorthand equality for literal field names that contain brackets.
    const content = /^filter\[(.*)\]$/.exec(name)?.[1] ?? ''
    const match = fields.has(content) ? null : /^(.*)\]\[([^\]]+)$/.exec(content)
    const field = match?.[1] ?? content
    const type = fields.get(field)
    const parsed = ListFilter.shape.operator.safeParse(match?.[2])

    if (!type || !parsed.success) throw new InputValidationError(422, 'unsupported query parameter', name)

    const operator = parsed.data ?? 'eq'

    if (operator === 'eq' && filters.some((filter) => filter.field === field && filter.operator === 'eq'))
      throw new InputValidationError(422, 'repeated query parameter', name)

    const value = filterValue(type, text)
    const format = isTemporal(type) ? type : undefined
    const filter = ListFilter.safeParse({ field, operator, value, format })

    if (!filter.success) throw new InputValidationError(422, 'invalid filter value', name)

    filters.push(filter.data)
  }

  const page = { number: params.get('page[number]'), size: params.get('page[size]') }
  const result = PaginationParams.safeParse({ page })

  if (!result.success) {
    const field = result.error.issues[0]?.path[1]

    throw new InputValidationError(422, 'invalid page', `page[${String(field)}]`)
  }

  return { page: result.data.page, filters, sort }
}
