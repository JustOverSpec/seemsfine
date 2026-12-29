import { HTTPException } from 'hono/http-exception'
import { matchedRoutes } from 'hono/route'
import { z } from 'zod'

import type { CallToolResult } from '@modelcontextprotocol/server'

import type { RequestContext } from '#middleware'
import type { FineServer } from '../server.ts'
import type { Endpoint } from './tools.ts'
import { ErrorResponse } from '#web/response'

const calls = new WeakMap<Request | RequestContext, { tenantId?: string; path: string; handled: boolean }>()

/** Recheck ownership after domain lookup because the hostname may have moved while parsing the MCP body. */
export function verifyDispatch(c: RequestContext) {
  const call = calls.get(c.req.raw)

  if (!call) return
  const route = matchedRoutes(c).find(({ method }) => method !== 'ALL')

  if (call.tenantId !== c.var.tenant?.id || route?.path !== call.path) throw new HTTPException(403)
  // Body middleware can replace c.req.raw while buffering a write. The Hono context stays the same.
  calls.set(c, call)
}

/** Require the registered handler to run before accepting a successful response from middleware. */
export function acceptDispatch(c: RequestContext) {
  const call = calls.get(c)

  if (!call) return
  const route = matchedRoutes(c)[c.req.routeIndex]

  if (route?.path !== call.path || call.tenantId !== c.var.tenant?.id) throw new HTTPException(403)
  call.handled = true
}

/** Re-enter Hono with a fixed route so middleware and input validation run before any application work. */
export async function dispatch(
  app: FineServer,
  c: RequestContext,
  { method, path, query }: Endpoint,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  const url = new URL(c.req.url)
  const segments = path.split('/')

  for (const [index, segment] of segments.entries()) {
    if (!segment.startsWith(':')) continue
    const key = segment.slice(1)
    const id = z.uuid().safeParse(args[key])

    if (!id.success) return { isError: true, content: [{ type: 'text', text: 'Invalid path identifier' }] }
    segments[index] = id.data
    delete args[key]
  }
  url.pathname = segments.join('/')
  url.search = ''

  // Forward only credentials because middleware can use any client header to override the enrolled method.
  const headers = new Headers({ Accept: 'application/json', 'Content-Type': 'application/json' })

  for (const key of ['Authorization', 'Cookie']) {
    const value = c.req.header(key)

    if (value !== undefined) headers.set(key, value)
  }
  if (query) {
    const parsed = query.safeParse(args)

    if (!parsed.success) return { isError: true, content: [{ type: 'text', text: 'Invalid tool arguments' }] }
    const { fields, include, sort, page, filter } = parsed.data

    if (include) url.searchParams.set('include', include.join(','))
    if (fields) url.searchParams.set('fields', fields.join(','))
    if (sort !== undefined) url.searchParams.set('sort', sort)
    if (page) {
      for (const [key, value] of Object.entries(page)) {
        url.searchParams.set(`page[${key}]`, String(value))
      }
    }
    if (filter) {
      for (const [field, value] of Object.entries(filter)) {
        if (typeof value === 'object') {
          for (const [operator, bound] of Object.entries(value)) {
            url.searchParams.set(`filter[${field}][${operator}]`, String(bound))
          }
        } else url.searchParams.set(`filter[${field}]`, String(value))
      }
    }
  } else if (method === 'GET') {
    for (const [key, value] of Object.entries(args)) {
      if (typeof value !== 'string')
        return { isError: true, content: [{ type: 'text', text: 'Expected query strings' }] }
      url.searchParams.set(key, value)
    }
  }
  const request = new Request(url.href, {
    method,
    headers,
    body: query || method === 'GET' ? undefined : JSON.stringify(args),
  })
  const call = { tenantId: c.var.tenant?.id, path, handled: false }

  // The original context checks this opening's identity even if the caller reuses its datastore.
  try {
    c.var.getDatastore()
  } catch {
    return { isError: true, content: [{ type: 'text', text: 'The server has closed' }] }
  }
  calls.set(request, call)
  const response = await app.request(request, undefined, c.env)

  if (response.ok && !call.handled)
    return { isError: true, content: [{ type: 'text', text: 'Tool route unavailable' }] }
  if (response.status === 204) return { content: [], isError: false }
  const body = await response.json().catch(() => null)
  const structuredContent = response.ok
    ? body
    : (ErrorResponse.safeParse(body).data ?? { errors: [{ status: response.status, title: 'Request failed' }] })

  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
    isError: !response.ok,
  }
}
