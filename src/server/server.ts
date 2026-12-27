import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { Datastore } from '#datastores'
import type { RequestContext, ServerEnv } from '#middleware'
import { Collection, resolveGraph, uniqueConstraints } from '#collections'
import { Controller } from '#controllers'
import { openDatastore } from '#datastores'
import { ConfigurationError, OutputValidationError } from '#errors'
import { domain, httpLogging, requestContext } from '#middleware'
import { TenantResource } from '#models'
import { config, initializeConfig, initializeLogger, log, setActiveDatastore } from '#services'
import { handleError, handleNotFound, parseJson, serviceUnavailable } from '#web/error-handler'
import { readListQuery, readSelection } from '#web/query-params'
import { listResponse, resourceResponse } from '#web/response'
import { DeploymentController } from '../controllers/deployment-controller.ts'
import { isTenantDomain } from '../web/middleware/domain.ts'
import { Inclusion } from './inclusion.ts'

export type CollectionAction = 'list' | 'create' | 'read' | 'update' | 'delete'

export type RegistrationOptions = {
  /** Require explicit approval before reading input or records so an omitted policy denies access. */
  authorize?: (c: RequestContext, action: CollectionAction) => boolean | Promise<boolean>
}

type ServerOptions = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a caller-owned connection to keep it open across server shutdowns. */
  datastore?: Datastore
  /** Set a separate tenant policy because built-in management runs before application middleware. */
  authorizeTenants?: RegistrationOptions['authorize']
}

type ServerServices = {
  datastore: Datastore
}

const tenants = new Collection({
  name: 'tenants',
  schema: TenantResource.refine((tenant) => isTenantDomain(tenant.domain), { path: ['domain'] }),
  controller: DeploymentController,
})

export class FineServer extends Hono<ServerEnv> {
  static #active?: FineServer
  readonly #supplied?: Datastore
  readonly #inclusion = new Inclusion()
  readonly #collections = new Map<string, Collection>()
  #servicesReady?: ServerServices
  #opening?: Promise<ServerServices>
  #closing?: Promise<void>

  /** Check readiness first so application handlers cannot run with partially initialized services. */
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

      return next()
    })
    this.use(requestContext())
    this.use(httpLogging)
    const resolveDomain = domain()

    this.use(async (c, next) => {
      if (config.deploymentMode === 'SOLO') return next()

      return resolveDomain(c, next)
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

    // Reserve the name in both modes so a Solo collection cannot replace the tenant index in a shared database.
    if (name === tenants.name) throw new TypeError('Collection tenants is reserved')
    if (this.#collections.has(name)) throw new TypeError(`Collection ${name} is already registered`)

    // Check both paths for overlap because a parameter can match a literal segment or another parameter.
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

  /** Share handlers so host-addressed tenant operations follow the same HTTP contract as ordinary collections. */
  #collectionHandlers(collection: Collection, authorize: RegistrationOptions['authorize']) {
    const { controller } = collection

    /** Require explicit approval and the applicable tenant scope so requests cannot default to unrestricted access. */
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
      /** Validate the created record before returning 201 so the response exposes only permitted fields. */
      create: async (c: RequestContext) => {
        await authorized(c, 'create')
        const body = await parseJson(c, z.unknown())
        const data = await controller.create(c, body, parentIds(c))

        return c.json(resourceResponse(await Controller.validateOutput(collection, data)), 201)
      },

      /** Validate each result before expanding links so hidden fields cannot supply relationship IDs. */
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

      /** Validate the authorized record before applying selectors so requests cannot recover hidden fields. */
      read: async (c: RequestContext, id: string) => {
        await authorized(c, 'read')
        const selection = readSelection(new URL(c.req.url).searchParams, collection)
        const data = await this.#inclusion.get(c, collection, id, parentIds(c))

        const output = await Controller.validateOutput(collection, data)
        const [record] = await this.#inclusion.expand(this, c, selection, [output])

        if (!record) throw new OutputValidationError()

        return c.json(resourceResponse(record))
      },

      /** Authorize the update before parsing the body so denied callers cannot probe validation rules. */
      update: async (c: RequestContext, id: string) => {
        await authorized(c, 'update')
        const body = await parseJson(c, z.unknown())
        const data = await controller.update(c, id, body, parentIds(c))

        return c.json(resourceResponse(await Controller.validateOutput(collection, data)))
      },

      /** Pass the parent IDs to deletion so a record cannot be removed through the wrong parent route. */
      delete: async (c: RequestContext, id: string) => {
        await authorized(c, 'delete')
        await controller.delete(c, id, parentIds(c))

        return c.body(null, 204)
      },
    }
  }

  /** Read the live configuration binding so servers built before initialization see the validated settings. */
  get config() {
    return config
  }

  /** Defer the listen address lookup so constructing the server does not require initialized configuration. */
  get hostname() {
    return config.serverListenIp
  }

  /** Defer the port lookup so constructing the server does not require initialized configuration. */
  get port() {
    return config.serverListenPort
  }

  /** Guard logger access so a shared logger from an earlier server cannot imply this one is ready. */
  get logger() {
    if (!this.#servicesReady) throw new Error('Await app.open() before accessing the logger')

    return log
  }

  /** Expose the connection only while ready so a closing server cannot hand it to new callers. */
  get datastore() {
    if (!this.#servicesReady) throw new Error('Await app.open() before accessing the datastore')

    return this.#servicesReady.datastore
  }

  /** Reserve the active server before startup so concurrent opens cannot publish competing connections. */
  async open(): Promise<void> {
    if (!this.#opening) {
      if (FineServer.#active && FineServer.#active !== this) {
        throw new ConfigurationError(500, 'Close the active FineServer before opening another')
      }
      FineServer.#active = this
      this.#opening = this.#initialize()
    }
    const opening = this.#opening

    try {
      const services = await opening

      // Publish only the current attempt because close() can retire it while services are starting.
      if (this.#opening === opening) {
        this.#servicesReady = services
        setActiveDatastore(services.datastore)
      }
    } catch (error) {
      if (this.#opening === opening) {
        this.#opening = undefined
        FineServer.#active = undefined
      }
      throw error
    }
  }

  /** Install resource constraints before admitting writes so even the first request must satisfy them. */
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
    const datastore = this.#supplied ?? (await openDatastore())

    try {
      const relationships = await resolveGraph(this.#collections)

      if (!datastore.enforceRelationships && Array.from(relationships.values()).some((rules) => rules.length)) {
        throw new TypeError('The datastore cannot enforce relationships')
      }

      if (multi) await datastore.enforceUnique(tenants.name, uniqueConstraints(tenants))

      // Pass empty lists too so changes to a model can remove obsolete constraints.
      for (const collection of this.#collections.values()) {
        await datastore.enforceUnique(collection.name, uniqueConstraints(collection))
      }
      if (relationships.size) await datastore.enforceRelationships?.(relationships)
    } catch (error) {
      if (!this.#supplied) await datastore.close()
      throw error
    }

    if (!config.serverSilentStartup) console.error('🏢 datastore ready')

    return { datastore }
  }

  /**
   * Stop admitting requests immediately and close server-owned connections even if startup is still in progress.
   * Stop the listener and drain active requests first if their handlers still need the datastore.
   */
  close(): Promise<void> {
    const opening = this.#opening

    if (!opening) return this.#closing ?? Promise.resolve()
    this.#opening = undefined
    this.#servicesReady = undefined
    setActiveDatastore()

    const closing = opening
      .then(
        ({ datastore }) => (this.#supplied ? undefined : datastore.close()),
        // An unsuccessful open has already released any owned connection. Its caller receives the startup error.
        () => undefined,
      )
      .finally(() => {
        if (this.#closing !== closing) return
        this.#closing = undefined
        // Keep the reservation for a queued reopen so another server cannot claim it during shutdown.
        if (!this.#opening) FineServer.#active = undefined
      })

    this.#closing = closing

    return closing
  }
}
