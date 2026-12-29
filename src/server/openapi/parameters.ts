import { z } from 'zod'

import type { CollectionDescription } from '#collections'
import { PaginationParams } from '#collections/list-query'
import { filterOperators } from '#datastores/datastore'

/**
 * Use form encoding with explode disabled so clients send one comma-separated parameter.
 * An empty fieldset is valid even if a projection exposes no fields. In that case maxItems limits
 * the selection to an empty array without asking clients to interpret an empty enum.
 */
export function describeSelection(name: string, values: string[], description: string) {
  return {
    name,
    in: 'query',
    description,
    style: 'form',
    explode: false,
    allowEmptyValue: name !== 'sort',
    schema: {
      type: 'array',
      ...(name === 'sort' && { minItems: 1, uniqueItems: true }),
      ...(values.length ? { items: { type: 'string', enum: values } } : { maxItems: 0 }),
    },
  }
}

/**
 * Share pagination and operator rules with the runtime. A field's type determines both the accepted
 * values and which comparisons make sense, but two fields can still produce the same query name.
 *
 * For example, filter[price][gt] means equality on a literal field named price][gt if it exists.
 * Match readListQuery by keeping that field's shorthand and omitting the greater-than parameter
 * for price. Publishing both would give clients two meanings for a single parameter.
 */
export function describeListParameters({ queryFields }: CollectionDescription) {
  const page = z.toJSONSchema(PaginationParams.shape.page)
  const pagination = Object.entries(page.properties ?? {}).map(([field, schema]) => ({
    name: `page[${field}]`,
    in: 'query',
    schema,
  }))
  const filters = Object.entries(queryFields).flatMap(([field, type]) => {
    const schema =
      type === 'date' || type === 'time' || type === 'datetime'
        ? { type: 'string', format: type === 'datetime' ? 'date-time' : type }
        : { type }
    const name = `filter[${field}]`

    return [
      { name, in: 'query', schema, description: 'Shorthand for equality. Use only one form per field.' },
      ...filterOperators(type)
        .filter((op) => !Object.hasOwn(queryFields, `${field}][${op}`))
        .map((op) => ({ name: `${name}[${op}]`, in: 'query', schema })),
    ]
  })
  // Omit unrepresentable sort terms because commas separate fields and the first dash means descending.
  const terms = Object.keys(queryFields)
    .filter((field) => !field.includes(','))
    .flatMap((field) => (field.startsWith('-') ? [`-${field}`] : [field, `-${field}`]))
  const sort = terms.length
    ? [describeSelection('sort', terms, 'List each field once. Prefix with - for descending order.')]
    : []

  return [...pagination, ...filters, ...sort]
}
