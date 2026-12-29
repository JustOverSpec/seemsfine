import { z } from 'zod'

import { Page } from '#collections/list-query'

export const ResourceResponse = z.object({
  data: z.record(z.string(), z.unknown()),
})

export type ResourceResponse = z.infer<typeof ResourceResponse>

// Reject leading double slashes and backslashes so pagination links cannot point to another host.
const link = z.string().regex(/^\/(?!\/)[^\\\s]*$/)

export const ResponseLinks = z.object({
  self: link,
  first: link,
  last: link,
  prev: link.nullable(),
  next: link.nullable(),
})

export type ResponseLinks = z.infer<typeof ResponseLinks>

export const ResponseMeta = z.object({
  pagination: z.object({
    page: Page,
    totalItems: z.int().nonnegative(),
    totalPages: z.int().nonnegative(),
    hasNextPage: z.boolean(),
    hasPrevPage: z.boolean(),
  }),
})

export type ResponseMeta = z.infer<typeof ResponseMeta>

export const ListResponse = z.object({
  data: z.array(ResourceResponse.shape.data),
  links: ResponseLinks,
  meta: ResponseMeta,
})

export type ListResponse = z.infer<typeof ListResponse>

export const ResponseError = z.object({
  status: z.int().min(400).max(599),
  title: z.string().min(1),
  detail: z.union([z.string(), z.record(z.string(), z.json()), z.array(z.json())]).optional(),
})

export type ResponseError = z.infer<typeof ResponseError>

export const ErrorResponse = z.object({
  errors: z.array(ResponseError).min(1),
})

export type ErrorResponse = z.infer<typeof ErrorResponse>

/**
 * Build navigation from the filtered total, even if the requested page returned no records.
 * For an empty collection the count is zero, but page numbers start at one. Link first and last
 * to page one so clients can follow either link without sending an invalid page number.
 */
function describePage(url: URL, page: Page, totalItems: number) {
  const totalPages = Math.ceil(totalItems / page.size)
  const hasNextPage = page.number < totalPages

  // Cap the previous page at the last result page so clients can recover from an out-of-range request.
  const prev = Math.min(page.number - 1, totalPages)
  const hasPrevPage = prev > 0

  /** Replace only the page values so repeated application parameters survive each navigation step. */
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

/** Select keys before reading values so a hidden getter cannot fail an otherwise valid response. */
export function selectFields(record: ResourceResponse['data'], fields: ReadonlySet<string>) {
  const keys = Object.keys(record).filter((key) => fields.has(key))

  return Object.fromEntries(keys.map((key) => [key, record[key]]))
}

/** Keep the response envelope independent of the selected model fields. */
export function resourceResponse(data: ResourceResponse['data']): ResourceResponse {
  return { data }
}

/** Build links from the original request while keeping the datastore independent of HTTP. */
export function listResponse(
  url: URL,
  page: Page,
  result: { records: ListResponse['data']; total: number },
): ListResponse {
  return { data: result.records, ...describePage(url, page, result.total) }
}
