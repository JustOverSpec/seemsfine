import { Hono } from 'hono'
import { etag } from 'hono/etag'
import { HTTPException } from 'hono/http-exception'
import { matchedRoutes } from 'hono/route'
import { z } from 'zod'

import type { CollectionDescription } from '#collections'
import type { Datastore } from '#datastores'
import type { RequestContext, ServerEnv } from '#middleware'
import type { Action, ActionDescription, RegisteredAction } from './action.ts'
import type { RegistrationOptions } from './mcp/tools.ts'
import { Collection, describeCollection } from '#collections'
import { Controller } from '#controllers'
import { openDatastore } from '#datastores'
import { ConfigurationError } from '#errors'
import { domain, httpLogging, requestContext } from '#middleware'
import { TenantResource } from '#models'
import { config, initializeConfig, initializeLogger, log, setActiveDatastore } from '#services'
import { readActionInput } from '#web/action'
import { handleError, handleNotFound, parseJson, serviceUnavailable } from '#web/error-handler'
import { readListQuery, readSelection } from '#web/query-params'
import { listResponse, resourceResponse, selectFields } from '#web/response'
import { apiIdentifierValidator, collectionPathValidator, strictInput } from '../collections/validators.ts'
import { DeploymentController } from '../controllers/deployment-controller.ts'
import { isTenantDomain } from '../web/middleware/domain.ts'
import { actionMethods, describeAction } from './action.ts'
import { Inclusion } from './inclusion.ts'
import { acceptDispatch, verifyDispatch } from './mcp/request.ts'
import { prepareMcp } from './mcp/server.ts'
import { prepareOpenApi } from './openapi/openapi.ts'
import { checkReservedPaths, checkRoute, prepareCollectionPaths } from './startup/collections.ts'
import { installConstraints } from './startup/constraints.ts'
import { resolveGraph } from './startup/relationships.ts'

export type ApplicationDescription = {
  deploymentMode: 'SOLO' | 'MULTI'
  deploymentDomain: string
  actions: ActionDescription[]
  collections: CollectionDescription[]
  tenants?: CollectionDescription
}

type ServerOptions = ConstructorParameters<typeof Hono>[0] & {
  /** Supply a caller-owned connection to keep it open across server shutdowns. */
  datastore?: Datastore
}

type ServerServices = {
  datastore: Datastore
  relationships: Awaited<ReturnType<typeof resolveGraph>>
  description?: ApplicationDescription
  mcp?: Awaited<ReturnType<typeof prepareMcp>>
  openApi?: {
    document: ReturnType<typeof prepareOpenApi>
    cached?: { origin: string; body: string; tag: string }
  }
}

const revalidateOpenApi = etag()
const tenants = new Collection({
  name: 'tenants',
  deletable: true,
  schema: TenantResource.refine((tenant) => isTenantDomain(tenant.domain), { path: ['domain'] }),
  controller: DeploymentController,
})

export class FineServer extends Hono<ServerEnv> {
  static #active?: FineServer
  readonly #supplied?: Datastore
  readonly #inclusion = new Inclusion()
  readonly #actions = new Map<string, RegisteredAction>()
  readonly #registrations = new Map<string, RegistrationOptions>()
  readonly #collections = new Map<string, Collection>()
  #servicesReady?: ServerServices
  #opening?: Promise<ServerServices>
  #closing?: Promise<void>

  /**
   * Check readiness before request logging because even the logger depends on startup. Bind datastore
   * access to this opening so a delayed handler cannot resume on a replacement connection.
   *
   * In Multi, serve the document before domain lookup because the reserved docs host has no tenant record.
   * Resolve the remaining hosts before dispatching management requests. The deployment host can list and
   * create registrations, while a tenant host can manage only the registration selected by its hostname.
   * Stop deployment requests here so they cannot reach application routes without a tenant.
   *
   * Hono runs handlers in registration order. Middleware added by the application runs too late to guard
   * built-in documentation, MCP or management routes. Tool calls re-enter the target route's middleware.
   */
  constructor({ datastore, ...options }: ServerOptions = {}) {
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
    this.get('/openapi.json', async (c, next) => {
      if (!config.openApiEnabled) return next()
      const url = new URL(c.req.url)

      if (config.deploymentMode === 'MULTI' && url.hostname !== `docs.${config.deploymentDomain}`) return next()
      const openApi = this.#servicesReady?.openApi

      if (!openApi) return serviceUnavailable(c)
      // Keep only the last origin so arbitrary hosts cannot grow the cache.
      if (openApi.cached?.origin !== url.origin) {
        const body = JSON.stringify(openApi.document(url.origin))

        openApi.cached = { origin: url.origin, body, tag: `"${Bun.SHA256.hash(body, 'hex')}"` }
      }
      const { body, tag } = openApi.cached

      return revalidateOpenApi(c, async () => {
        c.res = c.body(body, 200, {
          'Cache-Control': 'private, no-cache',
          'Content-Type': 'application/json',
          ETag: tag,
        })
      })
    })
    const resolveDomain = domain()

    this.use(async (c, next) => {
      if (config.deploymentMode === 'SOLO') return next()

      return resolveDomain(c, next)
    })

    const management = this.#collectionHandlers(tenants)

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
      verifyDispatch(c)
      if (config.deploymentMode === 'MULTI' && !c.var.tenant) return c.notFound()

      return next()
    })
    this.use('/mcp', (c, next) => {
      const mcp = this.#servicesReady?.mcp

      if (!mcp) return next()
      // Copied routes cannot re-enter the mounting application's middleware.
      const route = matchedRoutes(c)[c.req.routeIndex]

      if (!route || !this.routes.includes(route)) throw new HTTPException(403)
      const origin = c.req.header('Origin')

      if (origin !== undefined && origin !== new URL(c.req.url).origin) throw new HTTPException(403)

      return mcp(c)
    })
  }

  /**
   * Register the routes now so they keep their position relative to application middleware.
   * Resolve links at startup or during offline inspection so targets can be registered later.
   */
  register(collection: Collection, options: RegistrationOptions = {}): void {
    if (this.#opening || this.#closing) throw new Error('Register collections before calling app.open()')
    const { path, itemPath } = prepareCollectionPaths(collection, this.#collections, this.routes, tenants.name)
    const handlers = this.#collectionHandlers(collection)

    this.post(path, handlers.create)
    this.get(path, handlers.list)
    this.get(itemPath, (c) => handlers.read(c, c.req.param('id')))
    this.patch(itemPath, (c) => handlers.update(c, c.req.param('id')))
    if (collection.deletable) this.delete(itemPath, (c) => handlers.delete(c, c.req.param('id')))
    this.#collections.set(collection.name, collection)
    this.#registrations.set(collection.name, options)
  }

  /** Install the declared method immediately so application middleware retains its registration order. */
  action<I extends z.core.$ZodShape, O extends z.ZodType>({
    name,
    method,
    path,
    input,
    output,
    mcp,
    handler,
  }: Action<I, O>): void {
    if (this.#opening || this.#closing) throw new Error('Register actions before calling app.open()')
    if (!actionMethods.includes(method)) throw new TypeError('Invalid action method')
    if (!apiIdentifierValidator.safeParse(name).success) throw new TypeError('Invalid action name')
    if (!collectionPathValidator.safeParse(path).success)
      throw new TypeError('An action path must contain only literal URL segments')
    if (!(input instanceof z.ZodObject)) throw new TypeError('Action input must be a Zod object')
    if (!(output instanceof z.ZodType)) throw new TypeError('Action output must be a Zod schema')
    if (this.#actions.has(name)) throw new TypeError(`Action ${name} is already registered`)
    checkRoute(this.routes, method, path)
    const schema = strictInput(input)

    this.on(method, path, async (c) => {
      acceptDispatch(c)
      Controller.resolveTenantScope(c)
      const body = await readActionInput(c, schema)
      const data = await output.parseAsync(await handler(c, body))

      // Even an optional schema must supply a value because JSON omits undefined properties.
      if (data === undefined) throw new HTTPException(500)

      return c.json(resourceResponse(data), 200)
    })
    this.#actions.set(name, { name, method, path, input: schema, output, mcp, routeIndex: this.routes.length - 1 })
  }

  /** Check routes added after each action too, before publishing a document or opening storage. */
  #checkRegistrations() {
    checkReservedPaths(this.#collections.values(), 'Collection')
    checkReservedPaths(this.#actions.values(), 'Action')
    if (config.mcpEnabled) {
      for (const { path } of [...this.#collections.values(), ...this.#actions.values()]) {
        if (path === '/mcp') throw new TypeError('The /mcp path is reserved')
      }
    }

    for (const { method, path, routeIndex } of this.#actions.values()) {
      checkRoute(this.routes.slice(routeIndex + 1), method, path)
    }
  }

  /** Use the same validated graph for documentation and storage so aliases follow resolved relationships. */
  #describe(
    relationships: ServerServices['relationships'],
    inclusions?: Map<string, Collection['inclusions']>,
  ): ApplicationDescription {
    return {
      deploymentMode: config.deploymentMode,
      deploymentDomain: config.deploymentDomain,
      ...(config.deploymentMode === 'MULTI' && { tenants: describeCollection(tenants) }),
      actions: Array.from(this.#actions.values(), describeAction),
      collections: Array.from(this.#collections.values(), (collection) =>
        describeCollection(collection, relationships.get(collection.name), inclusions?.get(collection.name)),
      ),
    }
  }

  /**
   * While running, reuse the graph from startup and copy the snapshot so a caller editing an example
   * cannot change later descriptions. With both metadata consumers disabled, the first call pays the cost
   * of generating the schemas.
   *
   * Offline, registrations can still change between calls. Resolve the graph again with a separate map
   * for inclusion aliases so inspection needs no connection and cannot replace the live routing metadata.
   */
  async describe(): Promise<ApplicationDescription> {
    const services = this.#servicesReady

    if (services) {
      services.description ??= this.#describe(services.relationships)

      return structuredClone(services.description)
    }

    initializeConfig()
    this.#checkRegistrations()
    const inclusions = new Map<string, Collection['inclusions']>()
    const relationships = await resolveGraph(this.#collections, inclusions)

    return this.#describe(relationships, inclusions)
  }

  /**
   * Share parsing, controller dispatch and response filtering across both kinds of routes. Application
   * routes take the item ID from the path. Tenant management gets it from the hostname and uses the
   * deployment registry, even when the request arrived on a tenant host.
   *
   * Validate selectors before fetching records so invalid fields also fail on empty pages. Keep the
   * original record available for link lookup so a fieldset can omit a visible foreign key and
   * still request the related record.
   */
  #collectionHandlers(collection: Collection) {
    const { controller, visibleFields } = collection

    /** Reject a changed tenant before an override can bypass the base controller's scope checks. */
    function verifyScope(c: RequestContext) {
      acceptDispatch(c)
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
      /** Filter the controller result so a successful write cannot return private fields. */
      create: async (c: RequestContext) => {
        verifyScope(c)
        const body = await parseJson(c, z.unknown())
        const data = await controller.create(c, body, parentIds(c))

        return c.json(resourceResponse(selectFields(data, visibleFields)), 201)
      },

      /** Resolve the fieldset once so every record on the page uses the same selection. */
      list: async (c: RequestContext) => {
        verifyScope(c)
        const url = new URL(c.req.url)

        const query = readListQuery(url.searchParams, collection.comparableFields)
        const selection = readSelection(url.searchParams, collection)
        const result = await controller.list(c, query, parentIds(c))

        const records = await this.#inclusion.expand(this, c, selection, result.records)

        return c.json(listResponse(url, query.page, { records, total: result.total }))
      },

      /** Use the same inclusion path as list requests so both return the same visible fields. */
      read: async (c: RequestContext, id: string) => {
        verifyScope(c)
        const selection = readSelection(new URL(c.req.url).searchParams, collection)
        const data = await this.#inclusion.get(c, collection, id, parentIds(c))

        const [record] = await this.#inclusion.expand(this, c, selection, [data])

        if (!record) throw new HTTPException(500)

        return c.json(resourceResponse(record))
      },

      /** Filter the updated record so custom controller results follow the same rules as creates. */
      update: async (c: RequestContext, id: string) => {
        verifyScope(c)
        const body = await parseJson(c, z.unknown())
        const data = await controller.update(c, id, body, parentIds(c))

        return c.json(resourceResponse(selectFields(data, visibleFields)))
      },

      /** Pass the parent IDs to deletion so a record cannot be removed through the wrong parent route. */
      delete: async (c: RequestContext, id: string) => {
        verifyScope(c)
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

  /**
   * Reserve the active server slot before the first await. Concurrent calls on this instance
   * share the same startup promise. Another server trying to open during that time gets a configuration error.
   *
   * A close followed by a reopen can replace the promise before the original attempt settles. Check its
   * identity on both paths so a late success cannot publish a retired connection and a late failure
   * cannot release the newer attempt's reservation.
   */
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

  /**
   * Finish the previous shutdown before touching storage. Install constraints before admitting writes
   * so the first request follows the same rules as every later one.
   *
   * Prepare the document here too. A schema generation failure must leave the server unavailable and
   * release any connection it opened. The caller retains ownership of a supplied connection on failure.
   */
  async #initialize(): Promise<ServerServices> {
    if (this.#closing) await this.#closing

    initializeConfig()
    this.#checkRegistrations()
    await initializeLogger()
    const datastore = this.#supplied ?? (await openDatastore())

    try {
      const relationships = await resolveGraph(this.#collections)

      await installConstraints(datastore, this.#collections.values(), tenants, relationships)
      // Zod introspection runs dynamic defaults, so share one snapshot and defer it when neither feature needs it.
      const description = config.openApiEnabled || config.mcpEnabled ? this.#describe(relationships) : undefined
      const openApi = description && config.openApiEnabled ? { document: prepareOpenApi(description) } : undefined
      const mcp =
        description && config.mcpEnabled
          ? await prepareMcp(this, description, this.#registrations, this.#actions)
          : undefined

      if (!config.serverSilentStartup) console.error('🏢 datastore ready')

      return { datastore, relationships, description, openApi, mcp }
    } catch (error) {
      if (!this.#supplied) await datastore.close()
      throw error
    }
  }

  /**
   * Withdraw both access paths immediately so new requests and service imports cannot use a closing
   * connection. If startup is pending, keep its promise long enough to release the connection it returns.
   * A queued reopen waits for that release and retains the active server reservation.
   *
   * Drain in-flight requests before calling close(). It waits for startup and storage cleanup only,
   * so a handler still running could lose access to its connection.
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
        // Leave startup errors to open() because startup already released any server-owned connection.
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
