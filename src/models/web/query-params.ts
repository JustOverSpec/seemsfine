import { z } from 'zod'

export const Page = z.object({
  number: z.int().positive().describe('Page number (1-based)'),
  size: z.int().positive().max(100).describe('Number of records per page'),
})

export type Page = z.infer<typeof Page>

/** Only decimal digits in query strings represent page numbers and sizes. */
function decimal(value: unknown) {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
}

export const PaginationParams = z.object({
  page: z
    .object({
      number: z.preprocess(decimal, Page.shape.number).default(1),
      size: z.preprocess(decimal, Page.shape.size).default(20),
    })
    .prefault({}),
})

export type PaginationParams = z.infer<typeof PaginationParams>

export const ListFilter = z.object({
  field: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
})

export type ListFilter = z.infer<typeof ListFilter>

export const ListSort = z.object({
  field: z.string(),
  descending: z.boolean(),
})

export type ListSort = z.infer<typeof ListSort>

export const QueryParams = PaginationParams.extend({
  filters: z.array(ListFilter).default([]),
  sort: z.array(ListSort).default([]),
})

export type QueryParams = z.infer<typeof QueryParams>
