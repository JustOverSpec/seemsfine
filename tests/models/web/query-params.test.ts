import { expect, test } from 'bun:test'

import { PaginationParams, QueryParams } from 'seemsfine/models'

test('pagination defaults absent fields and accepts only positive decimal pages within the limits', () => {
  expect(PaginationParams.parse({})).toEqual({ page: { number: 1, size: 20 } })
  expect(PaginationParams.parse({ page: { number: '02' } })).toEqual({ page: { number: 2, size: 20 } })

  for (const size of [1, 2, 99, 100]) {
    expect(PaginationParams.parse({ page: { size: String(size) } })).toEqual({ page: { number: 1, size } })
  }

  for (const size of [0, 101, '', '1.0', '1e1', '-1', '+1', ' 2', null]) {
    expect(PaginationParams.safeParse({ page: { size } }).success).toBe(false)
  }

  for (const number of ['0', '9007199254740992']) {
    expect(PaginationParams.safeParse({ page: { number } }).success).toBe(false)
  }

  expect(PaginationParams.parse({ page: { number: '9007199254740991' } }).page.number).toBe(Number.MAX_SAFE_INTEGER)
})

test('normalized list queries preserve typed filters and ordered sort terms', () => {
  const filters = [
    { field: 'reference', value: '005' },
    { field: 'quantity', value: 5 },
    { field: 'paid', value: false },
  ]
  const sort = [
    { field: 'total', descending: true },
    { field: 'name', descending: false },
  ]
  const page = { number: 1, size: 20 }
  const query: QueryParams = QueryParams.parse({ filters, sort })

  expect(query).toEqual({ page, filters, sort })
  expect(QueryParams.parse({})).toEqual({ page, filters: [], sort: [] })
  expect(QueryParams.safeParse({ filters: [{ field: 'total', value: {} }] }).success).toBe(false)
  expect(QueryParams.safeParse({ sort: [{ field: 'total', descending: 'false' }] }).success).toBe(false)
})
