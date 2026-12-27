import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { every } from 'hono/combine'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { Datastore, Relationship } from '#datastores'
import type { RequestContext, ServerEnv } from '#middleware'
import type { Logger } from '../logging/logger.ts'
import { Controller } from '#controllers'
import { openDatastore } from '#datastores'
import { enforceUniqueConstraints } from '#datastores/constraints'
import { OutputValidationError } from '#errors'
import { domain, requestContext } from '#middleware'
import { TenantResource } from '#models'
import { config, initializeConfig, initializeLogger, logger } from '#services'
import {
  handleError,
  handleNotFound,
  listResponse,
  parseJson,
  readListQuery,
  readSelection,
  resourceResponse,
  serviceUnavailable,
} from '#web'
import { DeploymentController } from '../controllers/deployment-controller.ts'
import { isTenantDomain } from '../middleware/domain.ts'
import { claimServer, releaseServer, setActiveDatastore } from './active-server.ts'
import { Collection } from './collection.ts'
import { Inclusion } from './inclusion.ts'

export type CollectionAction = 'list' | 'create' | 'read' | 'update' | 'delete'

export type RegistrationOptions = {
  /** Only an explicit true permits the action. The policy runs before reading the body, query or record. */
  authorize?: (c: RequestContext, action: CollectionAction) => boolean | Promise<boolean>
}

type ServerOptions = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a connection that the caller will close. Otherwise the server opens its own. */
  datastore?: Datastore
  /** Authorize built-in management before application routes and middleware run. */
  authorizeTenants?: RegistrationOptions['authorize']
}

type ServerServices = {
  logger: Logger
  datastore: Datastore
  middleware: MiddlewareHandler
}

const tenants = new Collection({
  name: 'tenants',
  schema: TenantResource.refine((tenant) => isTenantDomain(tenant.domain), { path: ['domain'] }),
  controller: DeploymentController,
})

export class FineServer extends Hono<ServerEnv> {
  readonly #supplied?: Datastore
  readonly #inclusion = new Inclusion()
  readonly #collections = new Map<string, Collection>()
  #servicesReady?: ServerServices
  #opening?: Promise<ServerServices>
  #closing?: Promise<void>

  /** Install the readiness check before any application middleware or routes. */
  constructor({ datastore, authorizeTenants, ...options }: ServerOptions = {}) {
    super(options)
    this.#supplied = datastore
    this.onError(handleError)
    this.notFound(handleNotFound)
    this.use(async (c, next) => {
      const services = this.#servicesReady

      if (!services) return serviceUnavailable(c)

      c.set('getDatastore', () => {
        if (this.#servicesReady !== services) throw new Error('The server has closed')

        return services.datastore
      })

      return services.middleware(c, next)
    })

    const management = this.#collectionHandlers(tenants, authorizeTenants)

    this.use('/tenants', async (c, next) => {
      if (config.deploymentMode === 'SOLO') return next()
      if (c.var.tenant) return c.notFound()
      if (c.req.method === 'POST') return management.create(c)
      if (c.req.method === 'GET' || c.req.method === 'HEAD') return management.list(c)

      return c.notFound()
    })
    this.use('/tenant', async (c, next) => {
      if (config.deploymentMode === 'SOLO') return next()
      const tenant = c.var.tenant

      if (!tenant) return c.notFound()
      if (c.req.method === 'GET' || c.req.method === 'HEAD') return management.read(c, tenant.id)
      if (c.req.method === 'PATCH') return management.update(c, tenant.id)
      if (c.req.method === 'DELETE') return management.delete(c, tenant.id)

      return c.notFound()
    })
    this.use(async (c, next) => {
      if (config.deploymentMode === 'MULTI' && !c.var.tenant) return c.notFound()

      return next()
    })
  }

  /** Mount the collection's routes and retain its identity for relationship checks at startup. */
  register(collection: Collection, { authorize }: RegistrationOptions = {}): void {
    if (this.#opening || this.#closing) throw new Error('Register collections before calling app.open()')
    const { name, path } = collection
    const item = `${path}/:id` as const

    // The same database may serve either mode. An application must never replace the tenant index.
    if (name === tenants.name) throw new TypeError('Collection tenants is reserved')
    if (this.#collections.has(name)) throw new TypeError(`Collection ${name} is already registered`)

    // Both list and item paths must be distinct. A parameter can match any literal or another parameter.
    const paths = [path.split('/'), item.split('/')]

    for (const route of this.routes) {
      if (route.method !== 'GET') continue
      const existing = route.path.split('/')

      for (const parts of paths) {
        if (
          parts.length === existing.length &&
          parts.every(
            (part, index) => part === existing[index] || part.startsWith(':') || existing[index]?.startsWith(':'),
          )
        )
          throw new TypeError(`Collection path ${path} is already in use`)
      }
    }

    const handlers = this.#collectionHandlers(collection, authorize)

    this.post(path, handlers.create)
    this.get(path, handlers.list)
    this.get(item, (c) => handlers.read(c, c.req.param('id')))
    this.patch(item, (c) => handlers.update(c, c.req.param('id')))
    this.delete(item, (c) => handlers.delete(c, c.req.param('id')))
    this.#collections.set(name, collection)
    this.#inclusion.policies.set(collection, authorize)
  }

  /** Share the HTTP contract across ordinary collections and the host-addressed tenant resource. */
  #collectionHandlers(collection: Collection, authorize: RegistrationOptions['authorize']) {
    const { controller } = collection

    /** Reject unapproved actions and missing tenant ownership before processing any input. */
    async function authorized(c: RequestContext, action: CollectionAction) {
      if ((await authorize?.(c, action)) !== true) throw new HTTPException(403)
      if (collection !== tenants) Controller.resolveTenantScope(c)
    }

    /** Pass only declared ancestor IDs so unrelated route parameters never affect record access. */
    function parentIds(c: RequestContext) {
      const parents: Record<string, string> = {}
      let child = collection

      while (child.parent && child.parentIdField) {
        const field = child.parentIdField
        const id = c.req.param(field)

        if (id !== undefined) parents[field] = id
        child = child.parent
      }

      return parents
    }

    return {
      /** Create a validated record with framework-managed fields. */
      create: async (c: RequestContext) => {
        await authorized(c, 'create')
        const body = await parseJson(c, z.unknown())
        const data = await controller.create(c, body, parentIds(c))

        return c.json(resourceResponse(await Controller.validateOutput(collection, data)), 201)
      },

      /** Apply filters and selection before returning a page of records. */
      list: async (c: RequestContext) => {
        await authorized(c, 'list')
        const url = new URL(c.req.url)

        const query = readListQuery(url.searchParams, collection.comparableFields)
        const selection = readSelection(url.searchParams, collection)
        const result = await controller.list(c, query, parentIds(c))

        const outputs = await Promise.all(result.records.map((record) => Controller.validateOutput(collection, record)))
        const records = await this.#inclusion.expand(this, c, selection, outputs)

        return c.json(listResponse(url, query.page, { records, total: result.total }))
      },

      /** Validate and project the authorized record. */
      read: async (c: RequestContext, id: string) => {
        await authorized(c, 'read')
        const selection = readSelection(new URL(c.req.url).searchParams, collection)
        const data = await this.#inclusion.get(c, collection, id, parentIds(c))

        const output = await Controller.validateOutput(collection, data)
        const [record] = await this.#inclusion.expand(this, c, selection, [output])

        if (!record) throw new OutputValidationError()

        return c.json(resourceResponse(record))
      },

      /** Check write permission before reading a partial update. */
      update: async (c: RequestContext, id: string) => {
        await authorized(c, 'update')
        const body = await parseJson(c, z.unknown())
        const data = await controller.update(c, id, body, parentIds(c))

        return c.json(resourceResponse(await Controller.validateOutput(collection, data)))
      },

      /** Verify permission before removing this record. */
      delete: async (c: RequestContext, id: string) => {
        await authorized(c, 'delete')
        await controller.delete(c, id, parentIds(c))

        return c.body(null, 204)
      },
    }
  }

  /** Follow explicit initialization even when the server was constructed before startup. */
  get config() {
    return config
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
      if (this.#opening === opening) {
        this.#servicesReady = services
        setActiveDatastore(this, services.datastore)
      }
    } catch (error) {
      if (this.#opening === opening) {
        this.#opening = undefined
        releaseServer(this)
      }
      throw error
    }
  }

  /** Check the entire graph before sending any constraint changes to the datastore. */
  async #relationships() {
    const graph = new Map<string, Relationship[]>()
    const visiting = new Set<string>()

    /** Complete shared dependencies once and reject any edge back to the current path. */
    const visit = async (collection: Collection): Promise<void> => {
      const { name } = collection

      if (graph.has(name)) return
      if (visiting.has(name)) throw new TypeError(`Relationship cycle at ${name}`)
      visiting.add(name)
      const rules = await collection.relationships(this.#collections)

      for (const rule of rules) {
        const target = this.#collections.get(rule.target)

        if (target) await visit(target)
      }

      visiting.delete(name)
      graph.set(name, rules)
    }

    for (const collection of this.#collections.values()) await visit(collection)

    return graph
  }

  /** Prepare middleware and resource constraints before publishing the connection. */
  async #initialize(): Promise<ServerServices> {
    if (this.#closing) await this.#closing

    initializeConfig()
    const multi = config.deploymentMode === 'MULTI'

    if (multi) {
      for (const { path } of this.#collections.values()) {
        if (path === '/tenant' || path === '/tenants') throw new TypeError(`Collection path ${path} is reserved`)
      }
    }

    await initializeLogger()
    const context = requestContext(logger)
    const middleware = multi ? every(context, domain()) : context
    const datastore = this.#supplied ?? (await openDatastore())

    try {
      const relationships = await this.#relationships()

      if (!datastore.enforceRelationships && Array.from(relationships.values()).some((rules) => rules.length)) {
        throw new TypeError('The datastore cannot enforce relationships')
      }

      if (multi) await enforceUniqueConstraints(datastore, new Map([[tenants.name, tenants]]))
      await enforceUniqueConstraints(datastore, this.#collections)
      if (relationships.size) await datastore.enforceRelationships?.(relationships)
    } catch (error) {
      if (!this.#supplied) await datastore.close()
      throw error
    }

    if (!config.serverSilentStartup) console.error('🏢 datastore ready')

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
    setActiveDatastore(this)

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
