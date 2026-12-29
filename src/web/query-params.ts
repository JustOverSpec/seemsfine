import type { Collection, ComparableFields, FieldType } from '#collections'
import type { QueryParams } from '#collections/list-query'
import type { ListSort } from '#datastores'
import { PaginationParams, repeatedFilter, resolveFilter, validateSort } from '#collections/list-query'
import { ListFilter } from '#datastores/datastore'
import { InputValidationError } from '#errors'

const jsonNumber = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/

/** Parse filters by field type so invalid numbers and booleans produce a validation error instead of a comparison. */
function filterValue(type: FieldType, text: string) {
  // Check JSON syntax here and let ListFilter reject numbers that overflow to infinity.
  if (type === 'number') return jsonNumber.test(text) ? Number(text) : undefined
  if (type !== 'boolean') return text
  if (text === 'true') return true
  if (text === 'false') return false
}

/** Reject repeated selectors so there is only one list of names to interpret, even when it is empty. */
function readNames(query: URLSearchParams, name: string) {
  const values = query.getAll(name)
  const text = values[0]

  if (values.length > 1) throw new InputValidationError(422, 'repeated query parameter', name)
  if (text === undefined) return undefined

  return new Set(text ? text.split(',') : [])
}

/**
 * Check field names against the visible model fields so selectors cannot expose hidden fields.
 * Omitting the fieldset keeps all permitted fields. An empty one keeps only the ID, if permitted.
 */
function readFieldset(query: URLSearchParams, visible: ReadonlySet<string>, name: string) {
  const fields = readNames(query, name)

  if (!fields) return visible

  for (const field of fields) {
    if (!field || !visible.has(field)) throw new InputValidationError(422, 'invalid fieldset', name)
  }
  if (visible.has('id')) fields.add('id')

  return fields
}

export type Selection = {
  fields: ReadonlySet<string>
  includes: Map<string, { field: string; target: Collection; fields: ReadonlySet<string> }>
}

/**
 * Resolve includes before reading their fieldsets so query order has no effect. Each alias gets its
 * own copy of the link because two aliases can point to the same collection with different selections,
 * and request-specific fields must never leak into the registered collection.
 *
 * Validate against the target schema before lookup so an invalid field fails even on an empty page
 * or a null link. Otherwise the same query could start failing as records are added.
 */
export function readSelection(query: URLSearchParams, collection: Collection): Selection {
  const fields = readFieldset(query, collection.visibleFields, 'fields')
  const includes: Selection['includes'] = new Map()

  for (const name of readNames(query, 'include') ?? []) {
    const link = collection.inclusions.get(name)

    if (!link) throw new InputValidationError(422, 'unknown relationship', 'include')
    includes.set(name, { ...link, fields: link.target.visibleFields })
  }

  for (const name of query.keys()) {
    if (name.startsWith('include[')) throw new InputValidationError(422, 'unsupported query parameter', name)
    if (!name.startsWith('fields[')) continue
    const alias = /^fields\[(.+)\]$/.exec(name)?.[1] ?? ''
    const link = includes.get(alias)

    if (!link) throw new InputValidationError(422, 'unsupported query parameter', name)
    link.fields = readFieldset(query, link.target.visibleFields, name)
  }

  return { fields, includes }
}

/**
 * Read pagination, filters and sorting while leaving unrelated parameters to the application.
 * Reject unsupported forms of these parameters because silently ignoring one could return the wrong records.
 *
 * Collect names before parsing values so a repeated parameter fails at its first position even when
 * its first value is invalid. The map retains insertion order, so an earlier invalid sort can still
 * take precedence over a later repeated filter.
 *
 * Match a complete field name before splitting off an operator. If the literal field price][gt exists,
 * filter[price][gt] selects it by equality. Otherwise the same spelling asks for prices above a bound.
 * Keep describeListParameters in sync so clients see exactly the interpretation the server will use.
 */
export function readListQuery(query: URLSearchParams, fields: ComparableFields): QueryParams {
  const params = new Map<string, string | undefined>()
  const filters: ListFilter[] = []
  // Track field and operator pairs separately because filter[x] and filter[x][eq] name the same comparison.
  const seen = new Set<string>()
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

    const content = /^filter\[(.*)\]$/.exec(name)?.[1] ?? ''
    const match = fields.has(content) ? null : /^(.*)\]\[([^\]]+)$/.exec(content)
    const field = match?.[1] ?? content
    const type = fields.get(field)
    const parsed = ListFilter.shape.operator.safeParse(match?.[2])

    if (!type || !parsed.success) throw new InputValidationError(422, 'unsupported query parameter', name)

    const operator = parsed.data ?? 'eq'

    if (repeatedFilter(seen, { field, operator })) throw new InputValidationError(422, 'repeated query parameter', name)

    const value = filterValue(type, text)
    const filter =
      value === undefined ? undefined : ListFilter.safeParse(resolveFilter({ field, operator, value }, type))

    if (!filter?.success) throw new InputValidationError(422, 'invalid filter value', name)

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
