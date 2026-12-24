import { z } from 'zod'

import type { ListFilter, ListSort } from '#datastores'
import { InputValidationError } from '#errors'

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
export function comparableFields(model: z.ZodObject) {
  const fields: ComparableFields = new Map()

  // Without the app's metadata, which can replace a type, or move it into a definition when it gives an ID.
  const options = { io: 'output', unrepresentable: 'any', metadata: z.registry<z.core.GlobalMeta>() } as const

  for (const [field, schema] of Object.entries(model.shape)) {
    if (!isPlainName(field)) continue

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

/** Reads the fields to sort by. Naming each only once also keeps the number of terms within what SQLite accepts. */
function sortTerms(text: string, fields: ComparableFields): ListSort[] {
  const terms = text.split(',').map((term) => {
    const descending = term.startsWith('-')

    return { field: descending ? term.slice(1) : term, descending }
  })
  const names = new Set(terms.map(({ field }) => field))

  if (names.size !== terms.length || terms.some(({ field }) => !fields.has(field))) {
    throw new InputValidationError(422, 'sort must list supported fields, each only once', 'sort')
  }

  return terms
}

/**
 * Reads the page, filters and sort a query asks for. JSON:API reserves the names `page`, `filter` and `sort`, alone or
 * before a bracket, so an unsupported one is an error: ignoring it would answer a different question.
 * Other names belong to the app.
 */
export function readListQuery(query: URLSearchParams, fields: ComparableFields) {
  const filters: ListFilter[] = []
  let sort: ListSort[] = []

  for (const [name, text] of query) {
    if (!/^(page|filter|sort)($|\[)/.test(name)) continue
    if (query.getAll(name).length > 1) throw new InputValidationError(422, 'repeated query parameter', name)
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

  const number = pageValue(query, 'page[number]', 1, Number.MAX_SAFE_INTEGER)
  const size = pageValue(query, 'page[size]', 20, 100)

  return { page: { number, size }, filters, sort }
}

/** Require a positive decimal integer, without signs, exponents or fractional parts. */
function pageValue(query: URLSearchParams, name: string, fallback: number, max: number) {
  const text = query.get(name)

  if (text === null) return fallback
  const value = Number(text)

  if (!/^\d+$/.test(text) || value < 1 || value > max) throw new InputValidationError(422, 'invalid page', name)

  return value
}

/** Describes a page by its position among all the records, and links to the pages around it. */
export function describePage(url: URL, page: { number: number; size: number }, totalItems: number) {
  const totalPages = Math.ceil(totalItems / page.size)
  const hasNextPage = page.number < totalPages

  // A page past the end leads back to the last one that exists.
  const prev = Math.min(page.number - 1, totalPages)
  const hasPrevPage = prev > 0

  /** Addresses another page with the same path and query, so that parameters the app itself uses are kept. */
  function link(number: number) {
    const query = new URLSearchParams(url.search)

    query.set('page[number]', String(number))
    query.set('page[size]', String(page.size))

    return `${url.pathname}?${query}`
  }

  return {
    links: {
      self: link(page.number),
      first: link(1),
      last: link(Math.max(totalPages, 1)),
      prev: hasPrevPage ? link(prev) : null,
      next: hasNextPage ? link(page.number + 1) : null,
    },
    meta: { pagination: { page, totalItems, totalPages, hasNextPage, hasPrevPage } },
  }
}
