import { Hono } from 'hono'

import type { DatastoreBackend } from 'seemsfine/datastores'
import type { FineDomain, FineDomainResolver, FineRequestVariables } from 'seemsfine/middleware'
import { config } from 'seemsfine/config'
import { openDatastore } from 'seemsfine/datastores'
import { domain, requestContext } from 'seemsfine/middleware'

import { handleError, handleNotFound } from './errors/error-handler.ts'
import { ConfigurationError } from './errors/errors.ts'
import { logger } from './services.ts'

type FineServerOptions<D extends FineDomain> = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a connection that the caller will close. Otherwise the server opens its own. */
  datastore?: DatastoreBackend
  /** Look up the registered domain for each Multi request. */
  resolveDomain?: FineDomainResolver<D>
}

export class FineServer<D extends FineDomain = FineDomain> extends Hono<{
  Variables: FineRequestVariables & { domain: D | undefined }
}> {
  private readonly ownsDatastore: boolean
  readonly datastore: DatastoreBackend
  readonly hostname = config.serverListenIp
  readonly port = config.serverListenPort

  /** Install defaults while preserving Hono's constructor options and handler overrides. */
  constructor({ datastore, resolveDomain, ...options }: FineServerOptions<D> = {}) {
    super(options)
    this.onError(handleError)
    this.notFound(handleNotFound)
    this.use(requestContext(logger))

    if (config.deploymentMode === 'MULTI') {
      if (typeof resolveDomain !== 'function') throw new ConfigurationError(500, 'MULTI requires resolveDomain')
      this.use(domain(resolveDomain))
    }

    this.ownsDatastore = datastore == null
    this.datastore = datastore ?? openDatastore()
  }

  /** Close the connection opened by this server. */
  async close() {
    if (this.ownsDatastore) await this.datastore.close()
  }
}
