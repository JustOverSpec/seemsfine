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
