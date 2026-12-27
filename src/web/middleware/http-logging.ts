import type { Context, MiddlewareHandler } from 'hono'

import type { RequestVariables } from './request-context.ts'
import { log } from '#services'

const logging = new WeakSet<Context>()

/** Log status and duration by request ID so slow requests can be traced without recording queries or bodies. */
export const httpLogging: MiddlewareHandler<{ Variables: RequestVariables }> = async (c, next) => {
  // Log once per context because a mounted app and its host may both install this middleware.
  if (logging.has(c)) return next()
  logging.add(c)
  const { requestId, elapsedMs } = c.var

  await next()
  // Skip unfinished responses because reading c.res early creates a misleading 200 placeholder.
  if (!c.finalized) return
  log.info(
    { requestId, method: c.req.method, path: c.req.path, status: c.res.status, duration: elapsedMs() },
    'HTTP request',
  )
}
