import type { MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { every } from 'hono/combine'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { Datastore, Relationship } from '#datastores'
import type { Domain, DomainResolver, RequestContext, ServerEnv } from '#middleware'
import type { Logger } from '../logging/logger.ts'
import type { Collection } from './collection.ts'
import { Controller } from '#controllers'
import { openDatastore } from '#datastores'
import { ensureConstraints } from '#datastores/constraints'
import { ConfigurationError } from '#errors'
import { domain, requestContext } from '#middleware'
import { getConfig, getDatastore, getLogger } from '#services'
import {
  handleError,
  handleNotFound,
  listResponse,
  parseJson,
  readFieldset,
  readIncludes,
  readListQuery,
  resourceResponse,
  selectFields,
  serviceUnavailable,
} from '#web'
import { claimServer, releaseServer } from './active-server.ts'
import { Inclusion } from './inclusion.ts'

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
  readonly #inclusion = new Inclusion<D>()
  readonly #collections = new Map<string, Collection>()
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

  /** Mount the collection's routes and retain its identity for relationship checks at startup. */
  register(collection: Collection, { authorize }: RegistrationOptions<D> = {}): void {
    if (this.#opening || this.#closing) throw new Error('Register collections before calling app.open()')
    const { name, path, controller } = collection
    const item = `${path}/:id` as const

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

    /** Reject unapproved actions and missing tenant ownership before processing any input. */
    async function authorized(c: RequestContext<D>, action: CollectionAction) {
      if ((await authorize?.(c, action)) !== true) throw new HTTPException(403)
      Controller.scope(c)
    }

    /** Pass only declared ancestor IDs so unrelated route parameters never affect record access. */
    function parentIds(c: RequestContext<D>) {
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

    this.post(path, async (c) => {
      await authorized(c, 'create')
      const body = await parseJson(c, z.unknown())
      const data = await controller.create(c, body, parentIds(c))

      return c.json(resourceResponse(await Controller.output(collection, data)), 201)
    })

    this.get(path, async (c) => {
      await authorized(c, 'list')
      const url = new URL(c.req.url)

      const query = readListQuery(url.searchParams, collection.comparableFields)
      const fields = readFieldset(url.searchParams, collection.outputValidator)
      const includes = readIncludes(url.searchParams, collection.inclusions)
      const result = await controller.list(c, query, parentIds(c))

      const outputs = await Promise.all(result.records.map((record) => Controller.output(collection, record)))
      const records = outputs.map((output) => selectFields(output, fields))

      await this.#inclusion.expand(this, c, includes, outputs, records)

      return c.json(listResponse(url, query.page, { records, total: result.total }))
    })

    this.get(item, async (c) => {
      await authorized(c, 'read')
      const query = new URL(c.req.url).searchParams
      const fields = readFieldset(query, collection.outputValidator)
      const includes = readIncludes(query, collection.inclusions)
      const data = await this.#inclusion.get(c, collection, c.req.param('id'), parentIds(c))

      const output = await Controller.output(collection, data)
      const record = selectFields(output, fields)

      await this.#inclusion.expand(this, c, includes, [output], [record])

      return c.json(resourceResponse(record))
    })

    this.patch(item, async (c) => {
      await authorized(c, 'update')
      const body = await parseJson(c, z.unknown())
      const data = await controller.update(c, c.req.param('id'), body, parentIds(c))

      return c.json(resourceResponse(await Controller.output(collection, data)))
    })

    this.delete(item, async (c) => {
      await authorized(c, 'delete')
      await controller.delete(c, c.req.param('id'), parentIds(c))

      return c.body(null, 204)
    })
    this.#collections.set(name, collection)
    this.#inclusion.policies.set(collection, authorize)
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

    const multi = this.config.deploymentMode === 'MULTI'

    if (multi && typeof this.#resolveDomain !== 'function') {
      throw new ConfigurationError(500, 'MULTI requires resolveDomain')
    }

    const logger = await getLogger()
    const context = requestContext(logger)
    const middleware = multi && this.#resolveDomain ? every(context, domain(this.#resolveDomain)) : context
    const datastore = this.#supplied ?? (await openDatastore())

    try {
      const relationships = await this.#relationships()
      const resources = new Map<string, z.ZodObject>()

      if (!datastore.enforceRelationships && Array.from(relationships.values()).some((rules) => rules.length)) {
        throw new TypeError('The datastore cannot enforce relationships')
      }

      for (const [name, collection] of this.#collections) resources.set(name, collection.schema)

      await ensureConstraints(datastore, resources)
      if (relationships.size) await datastore.enforceRelationships?.(relationships)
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
