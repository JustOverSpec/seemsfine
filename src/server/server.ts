import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { every } from 'hono/combine'

import type { Datastore } from '#datastores'
import type { Domain, DomainResolver, ServerEnv } from '#middleware'
import type { Logger } from '../logging/logger.ts'
import type { ResourceOptions } from './application-resource.ts'
import type { ResourceModel } from './resource.ts'
import { openDatastore } from '#datastores'
import { ensureConstraints } from '#datastores/constraints'
import { ConfigurationError } from '#errors'
import { domain, requestContext } from '#middleware'
import { getConfig, getDatastore, getLogger } from '#services'
import { handleError, handleNotFound, serviceUnavailable } from '#web'
import { claimServer, releaseServer } from './active-server.ts'
import { registerResource } from './application-resource.ts'
import { Collection } from './collection.ts'
import { FineResource } from './resource.ts'

type ServerOptions<D extends Domain> = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a connection that the caller will close. Otherwise the server opens its own. */
  datastore?: Datastore
  /** Look up the registered domain for each Multi request. */
  resolveDomain?: DomainResolver<D>
}

type ServerServices = {
  logger: Logger
  datastore: Datastore
  middleware: MiddlewareHandler
}

export class FineServer<D extends Domain = Domain> extends Hono<ServerEnv<D>> {
  readonly config = getConfig()
  readonly #supplied?: Datastore
  readonly #resolveDomain?: DomainResolver<D>
  readonly #resources = new Map<string, ResourceModel>()
  #servicesReady?: ServerServices
  #opening?: Promise<ServerServices>
  #closing?: Promise<void>

  /** Install the readiness check before any application middleware or routes. */
  constructor({ datastore, resolveDomain, ...options }: ServerOptions<D> = {}) {
    super(options)
    this.#supplied = datastore
    this.#resolveDomain = resolveDomain
    this.onError(handleError)
    this.notFound(handleNotFound)
    this.use(async (c, next) => {
      const services = this.#servicesReady

      if (!services) return serviceUnavailable(c)

      c.set('getDatastore', () => {
        if (this.#servicesReady !== services) throw new Error('The server has closed')

        return getDatastore()
      })

      return services.middleware(c, next)
    })
  }

  /** Register a declaration with an explicit HTTP policy. Access is denied by default. */
  resource<M extends ResourceModel>(collection: Collection<M>, options?: ResourceOptions<D>): void

  /** Register routes and return a trusted handle. Direct calls bypass HTTP authorization. */
  resource<M extends ResourceModel>(name: string, model: M, options?: ResourceOptions<D>): FineResource<M>

  /** Register the schema for constraint discovery before startup. */
  resource<M extends ResourceModel>(
    source: string | Collection<M>,
    modelOrOptions?: M | ResourceOptions<D>,
    options?: ResourceOptions<D>,
  ) {
    if (this.#opening || this.#closing) throw new Error('Register resources before calling app.open()')
    const collection =
      source instanceof Collection ? source : new Collection({ name: source, schema: modelOrOptions as M })
    const { name, schema } = collection

    if (this.#resources.has(name)) throw new TypeError(`Resource ${name} is already registered`)
    registerResource(this, collection, source instanceof Collection ? (modelOrOptions as ResourceOptions<D>) : options)
    this.#resources.set(name, schema)

    if (typeof source === 'string') return new FineResource(collection, () => this.datastore)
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
      await ensureConstraints(datastore, this.#resources)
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
