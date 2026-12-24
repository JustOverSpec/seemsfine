import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { every } from 'hono/combine'

import type { Datastore } from '#datastores'
import type { FineDomain, FineDomainResolver, FineRequestVariables } from '#middleware'
import type { Logger } from '../logging/logger.ts'
import type { ResourceOptions } from './application-resource.ts'
import type { ResourceModel } from './resource.ts'
import { openDatastore } from '#datastores'
import { ConfigurationError } from '#errors'
import { domain, requestContext } from '#middleware'
import { getConfig, getLogger } from '#services'
import { claimServer, releaseServer } from './active-server.ts'
import { registerResource } from './application-resource.ts'
import { handleError, handleNotFound, serviceUnavailable } from './errors/error-handler.ts'
import { FineResource, initializeResource } from './resource.ts'

type FineServerOptions<D extends FineDomain> = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a connection that the caller will close. Otherwise the server opens its own. */
  datastore?: Datastore
  /** Look up the registered domain for each Multi request. */
  resolveDomain?: FineDomainResolver<D>
}

type ServerServices = {
  logger: Logger
  datastore: Datastore
  middleware: MiddlewareHandler
}

export class FineServer<D extends FineDomain = FineDomain> extends Hono<{
  Variables: FineRequestVariables & { domain: D | undefined }
}> {
  readonly config = getConfig()
  readonly #supplied?: Datastore
  readonly #resolveDomain?: FineDomainResolver<D>
  readonly #resources = new Map<string, ResourceModel>()
  #servicesReady?: ServerServices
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
      const services = this.#servicesReady

      if (!services) return serviceUnavailable(c)

      return services.middleware(c, next)
    })
  }

  /**
   * Register CRUD routes before app.open() and return a typed handle for trusted application code.
   * HTTP access is denied unless authorize returns true. Direct calls bypass that policy and require
   * forTenant(tenantId) in Multi. Each opening installs the model's unique constraints before serving requests.
   */
  resource<M extends ResourceModel>(name: string, model: M, options?: ResourceOptions<D>) {
    if (this.#opening || this.#closing) throw new Error('Register resources before calling app.open()')
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(name)) {
      throw new TypeError('A resource name must contain only letters, digits, underscores and hyphens')
    }
    if (this.#resources.has(name)) throw new TypeError(`Resource ${name} is already registered`)
    const resource = new FineResource(name, model, () => this.datastore)

    registerResource(this, resource, options)
    this.#resources.set(name, model)

    return resource
  }

  /** Read the configured listen address when the runtime needs it. */
  get hostname() {
    return this.config.serverListenIp
  }

  /** Read the configured listen port when the runtime needs it. */
  get port() {
    return this.config.serverListenPort
  }

  /** Return the application logger while this server is ready. */
  get logger() {
    if (!this.#servicesReady) throw new Error('Await app.open() before accessing the logger')

    return this.#servicesReady.logger
  }

  /** Return the active connection only after startup completes. */
  get datastore() {
    if (!this.#servicesReady) throw new Error('Await app.open() before accessing the datastore')

    return this.#servicesReady.datastore
  }

  /** Validate the deployment and initialize services before admitting requests. */
  async open(): Promise<void> {
    if (!this.#opening) {
      claimServer(this)
      this.#opening = this.#initialize()
    }
    const opening = this.#opening

    try {
      const services = await opening

      // A close can retire this attempt while its logger or datastore is still starting.
      if (this.#opening === opening) this.#servicesReady = services
    } catch (error) {
      if (this.#opening === opening) {
        this.#opening = undefined
        releaseServer(this)
      }
      throw error
    }
  }

  /** Prepare middleware and resource constraints before publishing the connection. */
  async #initialize(): Promise<ServerServices> {
    if (this.#closing) await this.#closing

    const multi = this.config.deploymentMode === 'MULTI'

    if (multi && typeof this.#resolveDomain !== 'function') {
      throw new ConfigurationError(500, 'MULTI requires resolveDomain')
    }

    const logger = await getLogger()
    const context = requestContext(logger)
    const middleware = multi && this.#resolveDomain ? every(context, domain(this.#resolveDomain)) : context
    const datastore = this.#supplied ?? (await openDatastore())

    try {
      for (const [name, model] of this.#resources) await initializeResource(name, model, datastore)
    } catch (error) {
      if (!this.#supplied) await datastore.close()
      throw error
    }

    if (!this.config.serverSilentStartup) console.error('🏢 datastore ready')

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
    this.#servicesReady = undefined

    const closing = opening
      .then(
        ({ datastore }) => (this.#supplied ? undefined : datastore.close()),
        // An unsuccessful open has already released any owned connection. Its caller receives the startup error.
        () => undefined,
      )
      .finally(() => {
        if (this.#closing !== closing) return
        this.#closing = undefined
        // A queued reopen keeps the same reservation through shutdown.
        if (!this.#opening) releaseServer(this)
      })

    this.#closing = closing

    return closing
  }
}
