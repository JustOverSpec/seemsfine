import { z } from 'zod'

import type { ListPage } from '#datastores'
import type { ComparableFields, FieldType } from './query-fields.ts'
import { ListFilter, ListSort } from '#datastores/datastore'
import { InputValidationError } from '#errors'
import { isTemporal } from './query-fields.ts'

export const Page = z.object({
  number: z.int().positive().describe('Page number (1-based)'),
  size: z.int().positive().max(100).describe('Number of records per page'),
})

export type Page = z.infer<typeof Page>

/** Convert only digit strings so page values cannot use exponents or hexadecimal notation. */
function decimal(value: unknown) {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
}

export const PaginationParams = z.object({
  page: z
    .object({
      number: z.preprocess(decimal, Page.shape.number).default(1),
      size: z.preprocess(decimal, Page.shape.size).default(20),
    })
    .prefault({}),
})

export type PaginationParams = z.infer<typeof PaginationParams>

export const QueryParams = PaginationParams.extend({
  filters: z.array(ListFilter).default([]),
  sort: z.array(ListSort).default([]),
})

export type QueryParams = z.infer<typeof QueryParams>

/** Allow partial page options so direct callers can use defaults without accepting URL strings. */
export type QueryInput = Omit<z.input<typeof QueryParams>, 'page'> & { page?: Partial<Page> }

/**
 * Use the collection's field type to interpret the comparison. An ISO timestamp and a plain string have
 * the same JavaScript type, but only the timestamp supports chronological range filters. Reject a caller's
 * conflicting format before it can change which operators the datastore accepts.
 */
export function resolveFilter(filter: ListFilter, type: FieldType | undefined) {
  const format = isTemporal(type) ? type : undefined

  if (
    !type ||
    typeof filter.value !== (format ? 'string' : type) ||
    (filter.format !== undefined && filter.format !== format)
  )
    return undefined

  return format ? { ...filter, format } : filter
}

/** Track shorthand and explicit equality under the same key so mixing the two cannot bypass duplicate checks. */
export function repeatedFilter(seen: Set<string>, { field, operator = 'eq' }: Pick<ListFilter, 'field' | 'operator'>) {
  const key = `${operator}:${field}`

  if (seen.has(key)) return true
  seen.add(key)

  return false
}

/**
 * Direct calls can omit options, and a controller override can change a query after the HTTP layer parses
 * it. Resolve the field formats again before validating operators, then check the complete query for
 * repeated filters and unsupported sort fields. This keeps both entry points subject to the same rules.
 */
export function resolveListQuery(input: QueryInput, fields: ComparableFields): QueryParams {
  if (Array.isArray(input?.filters)) {
    const filters = input.filters.map((filter) => {
      const resolved = resolveFilter(filter, fields.get(filter?.field))

      if (!resolved) throw new InputValidationError(422, 'invalid filter')

      return resolved
    })

    input = { ...input, filters }
  }
  const result = QueryParams.safeParse(input)

  if (!result.success) throw new InputValidationError(422, 'invalid list query')
  const seen = new Set<string>()

  for (const filter of result.data.filters) {
    if (repeatedFilter(seen, filter)) throw new InputValidationError(422, 'repeated filter', filter.field)
  }
  validateSort(result.data.sort, fields)

  return result.data
}

/** Require distinct, queryable sort fields so repeated names cannot inflate the SQLite ORDER BY clause. */
export function validateSort(sort: ListSort[], fields: ComparableFields) {
  const seen = new Set<string>()

  for (const { field } of sort) {
    if (!fields.has(field) || seen.has(field)) {
      throw new InputValidationError(422, 'sort must list supported fields, each only once', 'sort')
    }
    seen.add(field)
  }
}

/** Bound the offset so even the last valid page number produces a safe datastore query. */
export function listPage({ page, filters, sort }: QueryParams): ListPage {
  return {
    offset: Math.min((page.number - 1) * page.size, Number.MAX_SAFE_INTEGER),
    limit: page.size,
    filters,
    sort,
  }
}
