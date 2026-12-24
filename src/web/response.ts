import type { JsonApiListResponse, JsonApiResponse, QueryParams } from '#models'
import { describePage } from './pagination.ts'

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
