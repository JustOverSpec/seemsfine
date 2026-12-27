import type { ListPage } from '../datastore.ts'
import { InputValidationError } from '#errors'
import { buildFieldPath, validateIdentifier } from './sql.ts'

/**
 * Compare integer UTC seconds and exact fractional digits as a pair. SQLite rounds fractions and limits offsets
 * to 14 hours, so let it parse only the local whole seconds and apply the explicit offset ourselves.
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

/** Share the owner and filters so the count matches the page. Break ties by rowid for stable pagination. */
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

  const order = sort.map(({ descending }) => `json_extract(document, ?) ${descending ? 'DESC' : 'ASC'}, `).join('')
  const paths = sort.map(({ field }) => buildFieldPath(field))

  return {
    pageQuery: `SELECT document ${matching} ORDER BY ${order}rowid LIMIT ? OFFSET ?`,
    countQuery: `SELECT count(*) AS total ${matching}`,
    values,
    paths,
  }
}
