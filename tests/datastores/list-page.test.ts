import { expect, test } from 'bun:test'

import { ListFilter, ListPage, ListSort } from 'seemsfine/datastores'

test('datastore list contracts accept typed terms independently of HTTP pagination', () => {
  const filter = ListFilter.parse({ field: 'price', operator: 'gte', value: 20 })
  const sort = ListSort.parse({ field: 'name', descending: false })
  const page = { offset: 0, limit: 101, filters: [filter], sort: [sort] }

  expect(ListPage.parse(page)).toEqual(page)
  expect(ListPage.safeParse({ ...page, offset: -1 }).success).toBe(false)
  expect(ListPage.safeParse({ ...page, limit: 0 }).success).toBe(false)
})

test('only numbers and declared temporal values support range filters', () => {
  const equality = ['eq', 'ne']
  const ordered = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte']

  for (const [filter, expected] of [
    [{ value: '2026-01-01' }, equality],
    [{ value: true }, equality],
    [{ value: 42 }, ordered],
    [{ value: '2026-01-01', format: 'date' }, ordered],
    [{ value: '18:30:00', format: 'time' }, ordered],
    [{ value: '2026-01-01T18:30:00Z', format: 'datetime' }, ordered],
  ] as const) {
    const accepted = ordered.filter((operator) => ListFilter.safeParse({ field: 'test', operator, ...filter }).success)

    expect(accepted).toEqual(expected)
  }
})
