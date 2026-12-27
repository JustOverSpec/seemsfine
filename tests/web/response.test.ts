import { expect, test } from 'bun:test'

import { ErrorResponse, ListResponse, ResourceResponse, ResponseLinks, ResponseMeta } from 'seemsfine/web'

test('single resource envelopes require an object and preserve application fields', () => {
  const body = { data: { id: '123', nested: { paid: false } } }
  const response: ResourceResponse = ResourceResponse.parse(body)

  expect(response).toEqual(body)
  expect(ResourceResponse.safeParse({ data: [body.data] }).success).toBe(false)
  expect(ResourceResponse.safeParse({}).success).toBe(false)
})

const links = { self: '/orders', first: '/orders', last: '/orders?page%5Bnumber%5D=2', prev: null, next: null }

test('pagination links stay on the requested origin', () => {
  expect(ResponseLinks.parse(links)).toEqual(links)

  for (const next of ['https://example.com', '//example.com', '/\\example.com', '/\t/example.com', 'orders', '']) {
    expect(ResponseLinks.safeParse({ ...links, next }).success, next).toBe(false)
  }
})

const pagination = {
  page: { number: 1, size: 20 },
  totalItems: 0,
  totalPages: 0,
  hasNextPage: false,
  hasPrevPage: false,
}

test('response metadata requires numeric page values and allows an empty collection', () => {
  expect(ResponseMeta.parse({ pagination })).toEqual({ pagination })

  for (const page of [{ number: '1', size: 20 }, { number: 1, size: 101 }, {}]) {
    expect(ResponseMeta.safeParse({ pagination: { ...pagination, page } }).success).toBe(false)
  }

  expect(ResponseMeta.safeParse({ pagination: { ...pagination, totalItems: -1 } }).success).toBe(false)
})

test('a collection response includes a list of records, pagination links and metadata', () => {
  const body = { data: [{ name: 'Order' }], links, meta: { pagination } }

  expect(ListResponse.parse(body)).toEqual(body)
  expect(ListResponse.safeParse({ ...body, data: {} }).success).toBe(false)
  expect(ListResponse.safeParse({ data: [] }).success).toBe(false)
})

test('error responses preserve structured details and require at least one HTTP error', () => {
  const error = { status: 422, title: 'validation error' }

  for (const detail of ['name', { path: ['name'] }, ['name'], undefined]) {
    const body = { errors: [{ ...error, detail }] }

    expect(ErrorResponse.parse(body)).toEqual(body)
  }

  for (const errors of [[], [{ ...error, status: 200 }], [{ ...error, status: 600 }], [{ ...error, detail: 42 }]]) {
    expect(ErrorResponse.safeParse({ errors }).success).toBe(false)
  }
})
