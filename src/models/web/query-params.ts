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

const temporal = {
  date: z.iso.date(),
  time: z.iso.time(),
  datetime: z.union([
    z.iso.datetime({ offset: true, local: true }),
    z.iso.datetime({ offset: true, local: true, precision: -1 }),
  ]),
}

export const ListFilter = z
  .object({
    field: z.string(),
    format: z.enum(['date', 'time', 'datetime']).optional(),
    operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']).optional(),
    value: z.union([z.string(), z.number(), z.boolean()]),
  })
  .refine(({ value, format, operator }) => {
    if (format) return temporal[format].safeParse(value).success

    return typeof value === 'number' || !operator || operator === 'eq' || operator === 'ne'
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

/** Controller calls may omit any page option while keeping page values numeric. */
export type QueryInput = Omit<z.input<typeof QueryParams>, 'page'> & { page?: Partial<Page> }
