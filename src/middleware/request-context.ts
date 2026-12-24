import type { Context, MiddlewareHandler } from 'hono'
import type { RequestIdVariables } from 'hono/request-id'
import { requestId } from 'hono/request-id'

import type { LoggerBackend } from '../logging/backend.ts'
import { requestLogger } from '../logging/request-logger.ts'

export type FineRequestVariables = RequestIdVariables & {
  logger: LoggerBackend

  /** Return milliseconds since the request context was initialized. */
  elapsedMs: () => number
}

const resolveId = requestId()
const initialized = new WeakSet<Context>()

/** Give downstream handlers a request ID, a scoped logger and an elapsed timer. */
export function requestContext(logger: LoggerBackend): MiddlewareHandler<{ Variables: FineRequestVariables }> {
  return (c, next) => {
    // Hono's route() can run multiple servers' middleware on the same context.
    if (initialized.has(c)) return next()

    return resolveId(c, async () => {
      const id = c.get('requestId')
      const start = performance.now()

      c.set('elapsedMs', () => performance.now() - start)
      c.set('logger', requestLogger(logger, { requestId: id, method: c.req.method, path: c.req.path }))

      initialized.add(c)

      await next()
      // Raw responses can discard or replace the header Hono set before dispatch.
      c.header('X-Request-Id', id)
    })
  }
}
