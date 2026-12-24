import { z } from 'zod'

import { Page } from './query-params.ts'

export const JsonApiResponse = z.object({
  data: z.record(z.string(), z.unknown()),
})

export type JsonApiResponse = z.infer<typeof JsonApiResponse>

// A second slash or backslash can turn a path into a link to another host.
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

export const JsonApiListResponse = z.object({
  data: z.array(JsonApiResponse.shape.data),
  links: ResponseLinks,
  meta: ResponseMeta,
})

export type JsonApiListResponse = z.infer<typeof JsonApiListResponse>

export const ResponseError = z.object({
  status: z.int().min(400).max(599),
  title: z.string().min(1),
  detail: z.union([z.string(), z.record(z.string(), z.json()), z.array(z.json())]).optional(),
})

export type ResponseError = z.infer<typeof ResponseError>

export const JsonApiErrorResponse = z.object({
  errors: z.array(ResponseError).min(1),
})

export type JsonApiErrorResponse = z.infer<typeof JsonApiErrorResponse>
