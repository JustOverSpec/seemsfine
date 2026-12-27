import type { Context, MiddlewareHandler } from 'hono'
import type { RequestIdVariables } from 'hono/request-id'
import { requestId } from 'hono/request-id'

import type { Datastore } from '#datastores'
import type { TenantResource } from '#models'

export type RequestVariables = RequestIdVariables & {
  /** Measure elapsed milliseconds from context initialization so handlers share a common start time. */
  elapsedMs: () => number
}

export type ServerEnv = {
  Variables: RequestVariables & {
    tenant: Readonly<TenantResource> | undefined
    /** Bind access to this server opening so an in-flight request cannot switch connections after a restart. */
    getDatastore: () => Datastore
  }
}

export type RequestContext = Context<ServerEnv>

const resolveId = requestId()
const initialized = new WeakSet<Context>()

/** Share one ID and timer so logs and response headers can be tied to the same request. */
export function requestContext(): MiddlewareHandler<{ Variables: RequestVariables }> {
  return (c, next) => {
    // Reuse the original ID and timer when Hono runs this middleware again on a mounted route.
    if (initialized.has(c)) return next()

    return resolveId(c, async () => {
      const id = c.get('requestId')
      const start = performance.now()

      c.set('elapsedMs', () => performance.now() - start)
      initialized.add(c)

      await next()
      // Restore the ID after dispatch because a raw response can replace the header set by Hono.
      c.header('X-Request-Id', id)
    })
  }
}
