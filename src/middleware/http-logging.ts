import type { Context, MiddlewareHandler } from 'hono'

import type { RequestVariables } from './request-context.ts'
import { log } from '#services'

const logging = new WeakSet<Context>()

/** Log the final response status and elapsed milliseconds without recording query strings or bodies. */
export const httpLogging: MiddlewareHandler<{ Variables: RequestVariables }> = async (c, next) => {
  // A mounted Hono app may register the same middleware on the outer request.
  if (logging.has(c)) return next()
  logging.add(c)
  const { requestId, elapsedMs } = c.var

  await next()
  // Reading c.res before Hono finalizes the response creates a placeholder with status 200.
  if (!c.finalized) return
  log.info(
    { requestId, method: c.req.method, path: c.req.path, status: c.res.status, duration: elapsedMs() },
    'HTTP request',
  )
}
