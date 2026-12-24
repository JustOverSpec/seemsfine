import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { every } from 'hono/combine'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { Datastore } from '#datastores'
import type { Domain, DomainResolver, RequestContext, ServerEnv } from '#middleware'
import type { ComparableFields } from '#web'
import type { Logger } from '../logging/logger.ts'
import type { Collection, ResourceModel } from './collection.ts'
import { Controller } from '#controllers'
import { openDatastore } from '#datastores'
import { ensureConstraints } from '#datastores/constraints'
import { ConfigurationError } from '#errors'
import { domain, requestContext } from '#middleware'
import { getConfig, getDatastore, getLogger } from '#services'
import {
  comparableFields,
  handleError,
  handleNotFound,
  listResponse,
  parseJson,
  readListQuery,
  resourceResponse,
  serviceUnavailable,
} from '#web'
import { claimServer, releaseServer } from './active-server.ts'

export type CollectionAction = 'list' | 'create' | 'read' | 'update' | 'delete'

export type RegistrationOptions<D extends Domain = Domain> = {
  /** Only an explicit true permits the action. The policy runs before reading the body, query or record. */
  authorize?: (c: RequestContext<D>, action: CollectionAction) => boolean | Promise<boolean>
}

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

  /** Mount the collection's HTTP routes and record its schema for constraint discovery at startup. */
  register(collection: Collection, { authorize }: RegistrationOptions<D> = {}): void {
    if (this.#opening || this.#closing) throw new Error('Register collections before calling app.open()')
    let comparable: ComparableFields | undefined
    const { name, schema, path, controller } = collection
    const item = `${path}/:id` as const

    if (this.#resources.has(name)) throw new TypeError(`Collection ${name} is already registered`)

    // Both the collection and every ID below it own a GET route.
    const parent = path.slice(0, path.lastIndexOf('/'))

    for (const route of this.routes) {
      if (route.method !== 'GET') continue
      if (
        route.path === path ||
        route.path === `${parent}/:id` ||
        route.path.slice(0, route.path.lastIndexOf('/')) === path
      ) {
        throw new TypeError(`Collection path ${path} is already in use`)
      }
    }

    /** Reject unapproved actions and missing tenant ownership before processing any input. */
    async function authorized(c: RequestContext<D>, action: CollectionAction) {
      if ((await authorize?.(c, action)) !== true) throw new HTTPException(403)
      Controller.scope(c)
    }

    this.post(path, async (c) => {
      await authorized(c, 'create')
      const body = await parseJson(c, z.unknown())
      const data = await controller.create(c, collection, body)

      return c.json(resourceResponse(await Controller.output(collection, data)), 201)
    })

    this.get(path, async (c) => {
      await authorized(c, 'list')
      const url = new URL(c.req.url)

      comparable ??= comparableFields(schema, collection.queryFields)
      const query = readListQuery(url.searchParams, comparable)
      const result = await controller.list(c, collection, query)

      const records = await Promise.all(result.records.map((record) => Controller.output(collection, record)))

      return c.json(listResponse(url, query.page, { records, total: result.total }))
    })

    this.get(item, async (c) => {
      await authorized(c, 'read')
      const data = await controller.get(c, collection, c.req.param('id'))

      return c.json(resourceResponse(await Controller.output(collection, data)))
    })

    this.patch(item, async (c) => {
      await authorized(c, 'update')
      const body = await parseJson(c, z.unknown())
      const data = await controller.update(c, collection, c.req.param('id'), body)

      return c.json(resourceResponse(await Controller.output(collection, data)))
    })

    this.delete(item, async (c) => {
      await authorized(c, 'delete')
      await controller.delete(c, collection, c.req.param('id'))

      return c.body(null, 204)
    })
    this.#resources.set(name, schema)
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
