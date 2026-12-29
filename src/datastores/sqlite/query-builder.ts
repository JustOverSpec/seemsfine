import type { ListPage } from '../datastore.ts'
import { InputValidationError } from '#errors'
import { buildFieldPath, validateIdentifier } from './sql.ts'

/**
 * ISO dates sort in calendar order as written. For times and datetimes, compare whole seconds
 * first and fractional digits second. SQLite rounds fractional seconds, so keep the digits as
 * text and trim trailing zeros. This makes .1 and .100 equal while preserving .1001 as later.
 *
 * Parse only the local whole seconds, allowing datetimes to omit seconds. Subtract the signed
 * offset ourselves because SQLite limits offsets to 14 hours. Without an offset or with Z, the
 * clock value needs no adjustment.
 */
function buildTimestampExpression(value: string, format: 'date' | 'time' | 'datetime') {
  if (format === 'date') return value
  if (format === 'time')
    return `(SELECT unixepoch(substr(stamp, 1, 8)), rtrim(substr(stamp, 10), '0')
    FROM (SELECT ${value} AS stamp))`

  return `(SELECT unixepoch(substr(stamp, 1, iif(substr(stamp, 17, 1) = ':', 19, 16))) -
    CASE WHEN substr(stamp, -6, 1) IN ('+', '-') THEN
      (substr(stamp, -5, 2) * 3600 + substr(stamp, -2) * 60) * iif(substr(stamp, -6, 1) = '-', -1, 1)
    ELSE 0 END,
    iif(substr(stamp, 20, 1) = '.', rtrim(substr(stamp, 21, length(stamp) - 20 -
      iif(substr(stamp, -6, 1) IN ('+', '-'), 6, 0)), 'Z0'), '')
    FROM (SELECT ${value} AS stamp))`
}

/**
 * Build one owner and filter clause for both reads so the total includes every match, even on
 * an empty page. Keep sort paths separate from the shared bindings because only the page query
 * uses them. Break ties by rowid so equal values keep insertion order across pages.
 *
 * Ordinary equality compares JSON text to distinguish values such as true and 1. Temporal filters
 * use the same date or time expression for every operator, so equivalent timestamps compare equal.
 * The enabled flag has its own test because older records can omit it.
 *
 * Check types before comparing unequal values or ranges. Otherwise SQLite's storage class ordering
 * could make an unrelated JSON type satisfy the filter.
 */
export function buildListQuery(collection: string, owner: string, page: ListPage) {
  const { filters = [], sort = [] } = page
  const values = [validateIdentifier(collection), owner]
  let matching = 'FROM fine_records WHERE collection = ? AND owner = ?'

  for (const { field, value, operator = 'eq', format } of filters) {
    const path = buildFieldPath(field)
    const comparison = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[operator]

    if (format && typeof value === 'string') {
      const stored = buildTimestampExpression('json_extract(document, ?)', format)
      const expected = buildTimestampExpression('?', format)

      matching += ` AND json_type(document, ?) = 'text' AND ${stored} ${comparison} ${expected}`
      values.push(path, path, value)
    } else if (field === 'enabled' && typeof value === 'boolean') {
      // Only a missing flag defaults to true. Match JSON boolean types to exclude nulls and numeric lookalikes.
      matching += " AND coalesce(json_type(document, ?), 'true') = ?"
      values.push(path, String(operator === 'ne' ? !value : value))
    } else if (collection === 'tenants' && field === 'domain' && operator === 'eq') {
      // SQLite can seek the unique expression index only when the JSON path is a literal.
      matching += ` AND NULLIF(document -> '$."domain"', 'null') = ?`
      values.push(JSON.stringify(value))
    } else if (operator === 'eq') {
      // Compare JSON text so true, 1 and "1" remain distinct.
      matching += ' AND document -> ? = ?'
      values.push(path, JSON.stringify(value))
    } else if (operator === 'ne') {
      const types =
        typeof value === 'number' ? "'integer','real'" : typeof value === 'boolean' ? "'true','false'" : "'text'"

      matching += ` AND json_type(document, ?) IN (${types}) AND document -> ? <> ?`
      values.push(path, path, JSON.stringify(value))
    } else {
      if (typeof value !== 'number') throw new InputValidationError(422, 'invalid list page')
      // Decode both JSON numbers alike. Binding a large integer directly as a double can shift an inclusive bound.
      matching += ` AND json_type(document, ?) IN ('integer','real')
        AND json_extract(document, ?) ${comparison} json_extract(?, '$')`
      values.push(path, path, JSON.stringify(value))
    }
  }

  const order = sort
    .map(({ field, descending }) => {
      // Default before extracting the JSON value so explicit nulls retain their original sort position.
      const value =
        field === 'enabled' ? "json_extract(coalesce(document -> ?, 'true'), '$')" : 'json_extract(document, ?)'

      return `${value} ${descending ? 'DESC' : 'ASC'}, `
    })
    .join('')
  const paths = sort.map(({ field }) => buildFieldPath(field))

  return {
    pageQuery: `SELECT document ${matching} ORDER BY ${order}rowid LIMIT ? OFFSET ?`,
    countQuery: `SELECT count(*) AS total ${matching}`,
    values,
    paths,
  }
}
