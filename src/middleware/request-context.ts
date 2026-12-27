import type { Context, MiddlewareHandler } from 'hono'
import type { RequestIdVariables } from 'hono/request-id'
import { requestId } from 'hono/request-id'

import type { Datastore } from '#datastores'
import type { Logger } from '../logging/logger.ts'
import type { Domain } from './domain.ts'
import { createHttpLogger } from '../logging/http-logger.ts'

export type RequestVariables = RequestIdVariables & {
  logger: Logger

  /** Return milliseconds since the request context was initialized. */
  elapsedMs: () => number
}

export type ServerEnv<D extends Domain = Domain> = {
  Variables: RequestVariables & {
    domain: D | undefined
    /** Resolve the connection only for this request's opening of the server. */
    getDatastore: () => Datastore
  }
}

export type RequestContext<D extends Domain = Domain> = Context<ServerEnv<D>>

const resolveId = requestId()
const initialized = new WeakSet<Context>()

/** Give downstream handlers a request ID, a request logger and an elapsed timer. */
export function requestContext(logger: Logger): MiddlewareHandler<{ Variables: RequestVariables }> {
  return (c, next) => {
    // Hono's route() can run multiple request context handlers on the same context.
    if (initialized.has(c)) return next()

    return resolveId(c, async () => {
      const id = c.get('requestId')
      const start = performance.now()

      c.set('elapsedMs', () => performance.now() - start)
      c.set('logger', createHttpLogger(logger, { requestId: id, method: c.req.method, path: c.req.path }))

      initialized.add(c)

      await next()
      // Raw responses can discard or replace the header Hono set before dispatch.
      c.header('X-Request-Id', id)
    })
  }
}
