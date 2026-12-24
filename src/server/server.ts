import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { every } from 'hono/combine'

import type { Datastore } from 'seemsfine/datastores'
import type { FineDomain, FineDomainResolver, FineRequestVariables } from 'seemsfine/middleware'
import { config } from 'seemsfine/config'
import { openDatastore } from 'seemsfine/datastores'
import { domain, requestContext } from 'seemsfine/middleware'

import type { LoggerBackend } from '../logging/backend.ts'
import { handleError, handleNotFound, serviceUnavailable } from './errors/error-handler.ts'
import { ConfigurationError } from './errors/errors.ts'
import { getLogger } from './services.ts'

type FineServerOptions<D extends FineDomain> = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a connection that the caller will close. Otherwise the server opens its own. */
  datastore?: Datastore
  /** Look up the registered domain for each Multi request. */
  resolveDomain?: FineDomainResolver<D>
}

type ServerServices = {
  logger: LoggerBackend
  datastore: Datastore
  middleware: MiddlewareHandler
}

export class FineServer<D extends FineDomain = FineDomain> extends Hono<{
  Variables: FineRequestVariables & { domain: D | undefined }
}> {
  readonly config = config
  readonly #supplied?: Datastore
  readonly #resolveDomain?: FineDomainResolver<D>
  #services?: ServerServices
  #opening?: Promise<ServerServices>
  #closing?: Promise<void>

  /** Install the readiness check before any application middleware or routes. */
  constructor({ datastore, resolveDomain, ...options }: FineServerOptions<D> = {}) {
    super(options)
    this.#supplied = datastore
    this.#resolveDomain = resolveDomain
    this.onError(handleError)
    this.notFound(handleNotFound)
    this.use(async (c, next) => {
      const services = this.#services

      if (!services) return serviceUnavailable(c)

      return services.middleware(c, next)
    })
  }

  /** Read the configured listen address when the runtime needs it. */
  get hostname() {
    return config.serverListenIp
  }

  /** Read the configured listen port when the runtime needs it. */
  get port() {
    return config.serverListenPort
  }

  /** Return the application logger while this server is ready. */
  get logger() {
    if (!this.#services) throw new Error('Await app.open() before accessing the logger')

    return this.#services.logger
  }

  /** Return the active connection only after startup completes. */
  get datastore() {
    if (!this.#services) throw new Error('Await app.open() before accessing the datastore')

    return this.#services.datastore
  }

  /** Validate the deployment and initialize services before admitting requests. */
  async open(): Promise<void> {
    this.#opening ??= this.#initialize()
    const opening = this.#opening

    try {
      const services = await opening

      // A close can retire this attempt while its logger or datastore is still starting.
      if (this.#opening === opening) this.#services = services
    } catch (error) {
      if (this.#opening === opening) this.#opening = undefined
      throw error
    }
  }

  /** Prepare the middleware once per opening and acquire the connection last. */
  async #initialize(): Promise<ServerServices> {
    if (this.#closing) await this.#closing

    const multi = config.deploymentMode === 'MULTI'

    if (multi && typeof this.#resolveDomain !== 'function') {
      throw new ConfigurationError(500, 'MULTI requires resolveDomain')
    }

    const logger = await getLogger()
    const context = requestContext(logger)
    const middleware = multi && this.#resolveDomain ? every(context, domain(this.#resolveDomain)) : context
    const datastore = this.#supplied ?? (await openDatastore())

    return { logger, datastore, middleware }
  }

  /**
   * Stop admitting requests immediately and release even a connection still opening.
   * Stop the listener and drain active requests first if their handlers still need the datastore.
   */
  close(): Promise<void> {
    const opening = this.#opening

    if (!opening) return this.#closing ?? Promise.resolve()
    this.#opening = undefined
    this.#services = undefined

    const closing = opening
      .then(
        ({ datastore }) => (this.#supplied ? undefined : datastore.close()),
        // An unsuccessful open acquired no connection. Its caller receives the startup error.
        () => undefined,
      )
      .finally(() => {
        if (this.#closing === closing) this.#closing = undefined
      })

    this.#closing = closing

    return closing
  }
}
