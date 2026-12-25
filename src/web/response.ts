import type { JsonApiListResponse, JsonApiResponse, QueryParams } from '#models'
import { describePage } from './pagination.ts'

/** Select from the validated output so fields can never restore a hidden value. */
export function selectFields(record: JsonApiResponse['data'], fields: ReadonlySet<string> | undefined) {
  if (!fields) return record

  return Object.fromEntries(Object.entries(record).filter(([key]) => fields.has(key)))
}

/** Wrap the stored output without running the application's transforms again. */
export function resourceResponse(data: JsonApiResponse['data']): JsonApiResponse {
  return { data }
}

/** Build links from the original request while keeping the datastore independent of HTTP. */
export function listResponse(
  url: URL,
  page: QueryParams['page'],
  result: { records: JsonApiListResponse['data']; total: number },
): JsonApiListResponse {
  return { data: result.records, ...describePage(url, page, result.total) }
}
