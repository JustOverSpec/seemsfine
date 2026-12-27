import type { MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'

import type { RequestContext, ServerEnv } from './request-context.ts'
import { TenantResource } from '#models'
import { config } from '#services'

const resolved = new WeakMap<RequestContext, TenantResource>()

/** Reject a replaced context value before an application handler can switch the datastore owner. */
export function requireTenantId(c: RequestContext) {
  const tenant = resolved.get(c)

  if (!tenant || tenant !== c.var.tenant) throw new HTTPException(403)

  return tenant.id
}

/** Apply the same hostname rules at registration and lookup so tenants cannot claim reserved hosts. */
export function isTenantDomain(hostname: string) {
  const separator = hostname.indexOf('.')
  const label = hostname.slice(0, separator)

  return (
    separator > 0 &&
    label !== 'deployment' &&
    label !== 'docs' &&
    hostname.slice(separator + 1) === config.deploymentDomain
  )
}

/** Distinguish the deployment host from registered tenant hosts so only tenant requests carry an owner. */
export function domain(): MiddlewareHandler<ServerEnv> {
  return async (c, next) => {
    const url = URL.parse(c.req.url)

    if (!url) throw new HTTPException(400, { message: 'Invalid Host header' })
    const { hostname } = url

    if (hostname === `deployment.${config.deploymentDomain}`) {
      c.set('tenant', undefined)

      return next()
    }
    if (!isTenantDomain(hostname) || !TenantResource.shape.domain.safeParse(hostname).success) return c.notFound()
    const registry = c.var.getDatastore().getScopedOperations({ deployment: true })
    const { records, total } = await registry.list('tenants', {
      offset: 0,
      limit: 1,
      filters: [{ field: 'domain', operator: 'eq', value: hostname }],
    })
    const tenant = TenantResource.safeParse(records[0])

    if (total !== 1 || !tenant.success || tenant.data.domain !== hostname) return c.notFound()
    resolved.set(c, tenant.data)
    c.set('tenant', Object.freeze(tenant.data))

    return next()
  }
}
