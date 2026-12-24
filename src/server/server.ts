import { Hono } from 'hono'

import type { FineDomain, FineDomainResolver, FineRequestVariables } from 'seemsfine/middleware'
import { config } from 'seemsfine/config'
import { domain, requestContext } from 'seemsfine/middleware'

import { handleError, handleNotFound } from './errors/error-handler.ts'
import { ConfigurationError } from './errors/errors.ts'
import { logger } from './services.ts'

type FineServerOptions<D extends FineDomain> = ConstructorParameters<typeof Hono>[0] & {
  /** Look up the registered domain for each Multi request. */
  resolveDomain?: FineDomainResolver<D>
}

export class FineServer<D extends FineDomain = FineDomain> extends Hono<{
  Variables: FineRequestVariables & { domain: D | undefined }
}> {
  readonly hostname = config.serverListenIp
  readonly port = config.serverListenPort

  /** Install defaults while preserving Hono's constructor options and handler overrides. */
  constructor({ resolveDomain, ...options }: FineServerOptions<D> = {}) {
    super(options)
    this.onError(handleError)
    this.notFound(handleNotFound)
    this.use(requestContext(logger))

    if (config.deploymentMode === 'MULTI') {
      if (typeof resolveDomain !== 'function') throw new ConfigurationError(500, 'MULTI requires resolveDomain')
      this.use(domain(resolveDomain))
    }
  }
}
