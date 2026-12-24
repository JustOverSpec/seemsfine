import type { MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import { getConfig } from '#services'

/** The lowercase hostname identifies the domain. Applications can add their own fields. */
export type FineDomain = {
  readonly hostname: string
  /** Multi resource routes require a stable tenant ID from the domain resolver. */
  readonly tenantId?: string
}

/** Find a domain by its lowercase hostname, or return undefined if it is unregistered. */
export type FineDomainResolver<D extends FineDomain = FineDomain> = (
  hostname: string,
) => D | undefined | Promise<D | undefined>

/** Resolve a direct subdomain once for downstream handlers. Registration alone does not authorize the caller. */
export function domain<D extends FineDomain>(
  resolveDomain: FineDomainResolver<D>,
): MiddlewareHandler<{ Variables: { domain: D | undefined } }> {
  return async (c, next) => {
    const url = URL.parse(c.req.url)

    if (!url) throw new HTTPException(400, { message: 'Invalid Host header' })

    const { hostname } = url
    const separator = hostname.indexOf('.')
    const label = hostname.slice(0, separator)

    if (
      !z.regexes.domain.test(hostname) ||
      hostname.slice(separator + 1) !== getConfig().deploymentDomain ||
      label === 'deployment' ||
      label === 'docs'
    ) {
      return c.notFound()
    }

    const record = await resolveDomain(hostname)

    if (record?.hostname !== hostname) return c.notFound()

    // Routed middleware shares a Hono context, but each resolver can return different fields.
    const previous = c.get('domain')

    c.set('domain', record)
    try {
      await next()
    } finally {
      if (previous !== undefined) c.set('domain', previous)
    }
  }
}
