import type { ListPage } from '#datastores'
import type { QueryParams } from '#models'

/** Bound the offset so even the last valid page number produces a safe datastore query. */
export function listPage({ page, filters, sort }: QueryParams): ListPage {
  return {
    offset: Math.min((page.number - 1) * page.size, Number.MAX_SAFE_INTEGER),
    limit: page.size,
    filters,
    sort,
  }
}

/** Describes a page by its position among all the records, and links to the pages around it. */
export function describePage(url: URL, page: QueryParams['page'], totalItems: number) {
  const totalPages = Math.ceil(totalItems / page.size)
  const hasNextPage = page.number < totalPages

  // A page past the end leads back to the last one that exists.
  const prev = Math.min(page.number - 1, totalPages)
  const hasPrevPage = prev > 0

  /** Addresses another page with the same path and query, so that parameters the app itself uses are kept. */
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
