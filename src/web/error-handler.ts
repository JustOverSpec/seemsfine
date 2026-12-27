import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ZodError, ZodType } from 'zod'
import { STATUS_CODES } from 'node:http'
import { HTTPException } from 'hono/http-exception'

import type { RequestVariables } from '#middleware'
import { BadRequestError, ConnectionError, FineError, InputValidationError } from '#errors'
import { config, log } from '#services'

const bodyHeaders = new Set(['content-type', 'content-length', 'content-encoding', 'etag', 'transfer-encoding'])

/** Report the unmatched method and path so callers can identify the route without echoing sensitive query values. */
export function handleNotFound(c: Context) {
  return c.json(
    { errors: [{ status: 404, title: 'Not Found', detail: `${c.req.method} ${c.req.path} not found` }] },
    404,
  )
}

/** Return a static 503 so requests during startup can fail safely before logging and request context exist. */
export function serviceUnavailable(c: Context) {
  return c.json(
    { errors: [{ status: 503, title: 'Service Unavailable', detail: 'The service is temporarily unavailable' }] },
    503,
  )
}

/** Log the original exception and keep server diagnostics out of the response. */
export function handleError<V extends RequestVariables>(error: Error, c: Context<{ Variables: V }>) {
  // Clear inherited body headers so Hono cannot reuse the old length or encoding for the JSON error.
  for (const name of bodyHeaders) c.header(name, undefined)

  const diagnostics = {
    requestId: c.var.requestId,
    method: c.req.method,
    path: c.req.path,
    elapsedMs: c.var.elapsedMs(),
    err: error,
  }

  if (error instanceof ConnectionError) {
    const fields = { ...diagnostics, status: 503 }

    if (config.datastoreConnectionErrorAction === 'exit') {
      log.fatal(fields, 'Datastore connection failed')
      process.exit(1)
    }
    log.error(fields, 'Datastore connection failed')

    return serviceUnavailable(c)
  }

  const declared = error instanceof FineError || error instanceof HTTPException ? error.status : 500
  const status = (
    Number.isInteger(declared) && declared >= 400 && declared <= 599 ? declared : 500
  ) as ContentfulStatusCode
  const fields = { ...diagnostics, status }

  const client = status < 500
  const title = (client && error.message) || STATUS_CODES[status] || 'HTTP Error'
  const detail = client
    ? error instanceof FineError
      ? error.detail
      : 'The request could not be completed'
    : 'An unexpected error occurred'

  if (client) log.warn(fields, title)
  else log.error(fields, title)

  if (error instanceof RequestValidationError) {
    // Custom issue messages can contain private input. Only expose the field path and issue code.
    const errors = error.cause.issues.flatMap((issue) => {
      const { code, path } = issue
      const paths = code === 'unrecognized_keys' ? issue.keys.map((key) => [...path, key]) : [path]

      return paths.map((path) => ({ status, title, detail: { path, code } }))
    })

    return c.json({ errors }, status)
  }

  const response = c.json({ errors: [{ status, title, detail }] }, status)

  if (error instanceof HTTPException && error.res) {
    // Preserve protocol headers so clients still receive authentication challenges with the JSON error.
    for (const [name, value] of error.res.headers) {
      if (bodyHeaders.has(name) || response.headers.get(name) === value) continue
      response.headers.append(name, value)
    }
  }

  return response
}

/** Parse and validate a JSON request body at the boundary where failures are known to be input errors. */
export async function parseJson<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let body: unknown

  try {
    body = await c.req.json()
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause
    const error = new BadRequestError(400, 'bad request', 'Malformed JSON request body')

    error.cause = cause
    throw error
  }

  const result = await schema.safeParseAsync(body)

  if (!result.success) throw new RequestValidationError(result.error)

  return result.data
}

/** Mark schema failures from request input while retaining the original issues for diagnostics. */
class RequestValidationError extends InputValidationError {
  /** Retain the Zod error so the handler can report field paths and codes without exposing private input. */
  constructor(override readonly cause: ZodError) {
    super(422, 'validation error')
  }
}
