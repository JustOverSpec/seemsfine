import { HTTPException } from 'hono/http-exception'
import { matchedRoutes } from 'hono/route'
import { z } from 'zod'

import type { ParentIds } from '#controllers'
import type { DatastoreOperations, DatastoreRecord } from '#datastores'
import type { Domain, RequestContext } from '#middleware'
import type { Selection } from '#web'
import type { Collection } from './collection.ts'
import type { FineServer, RegistrationOptions } from './server.ts'
import { Controller } from '#controllers'
import { OutputValidationError, RecordNotFoundError } from '#errors'
import { JsonApiResponse } from '#models'
import { selectFields } from '#web'
import { readIncluded } from '../controllers/resource-controller.ts'

type Data = Record<string, unknown>

type Read = {
  target: Collection
  tenantId?: string
  record: DatastoreRecord
  authorized: boolean
}

const idSchema = z.uuid()

/** Use stored ancestor IDs to reconstruct each target route, even for references into a separate hierarchy. */
async function itemPaths(operations: DatastoreOperations, target: Collection, rows: Map<string, DatastoreRecord>) {
  const paths = new Map<string, string>()
  const current = new Map(rows)

  for (const id of rows.keys()) {
    if (!idSchema.safeParse(id).success) throw new RecordNotFoundError()
    paths.set(id, `${target.path}/${id}`)
  }

  let child = target

  while (child.parent && child.parentIdField && current.size) {
    const field = child.parentIdField
    const parents = new Map<string, string>()

    for (const [id, row] of current) {
      const parent = idSchema.safeParse(row[field])
      const path = paths.get(id)

      if (!parent.success || !path) throw new RecordNotFoundError()
      parents.set(id, parent.data)
      paths.set(id, path.replace(`/:${field}/`, `/${parent.data}/`))
    }

    child = child.parent
    if (!child.parent) break
    const ancestors = await operations.getByIds(child.name, [...new Set(parents.values())])

    for (const [id, parent] of parents) {
      const row = ancestors.get(parent)

      if (!row) throw new RecordNotFoundError()
      current.set(id, row)
    }
  }

  return paths
}

/** Reuse each target's GET route while loading its records in batches scoped to this request. */
export class Inclusion<D extends Domain> {
  readonly policies = new Map<Collection, RegistrationOptions<D>['authorize']>()
  readonly #requests = new WeakMap<Request, Read>()

  /** Only the intended, authorized target route may consume a prefetched record. */
  get(c: RequestContext<D>, target: Collection, id: string, parents: ParentIds) {
    const read = this.#requests.get(c.req.raw)

    if (!read) return target.controller.get(c, id, parents)
    if (read.target !== target || read.record.id !== id || read.tenantId !== Controller.resolveTenantScope(c).tenantId)
      throw new HTTPException(403)
    read.authorized = true

    return readIncluded(c, target, read.record, parents)
  }

  /** Dispatch a distinct item once so custom controllers and output validators run as for a direct read. */
  async #read(app: FineServer<D>, c: RequestContext<D>, target: Collection, record: DatastoreRecord, path: string) {
    const url = new URL(c.req.url)

    url.pathname = path
    url.search = ''
    const headers = new Headers(c.req.raw.headers)

    for (const key of [...headers.keys()]) {
      if (key.startsWith('if-') || ['range', 'accept-encoding', 'content-length', 'transfer-encoding'].includes(key))
        headers.delete(key)
    }
    const request = new Request(url.href, { headers })
    const read = { target, tenantId: Controller.resolveTenantScope(c).tenantId, record, authorized: false }

    this.#requests.set(request, read)
    try {
      const response = await app.request(request, undefined, c.env)

      if (response.status >= 500) throw new OutputValidationError()
      if (!read.authorized || response.status !== 200) throw new HTTPException(403)

      return JsonApiResponse.parse(await response.json()).data
    } finally {
      this.#requests.delete(request)
    }
  }

  /** Group links to the same collection so shared records need one lookup and one authorized representation. */
  async expand(app: FineServer<D>, c: RequestContext<D>, { fields, includes }: Selection<Collection>, outputs: Data[]) {
    // Resolve links from the full validated output even if the fieldset omits their foreign keys.
    const records = fields ? outputs.map((output) => selectFields(output, fields)) : outputs

    if (!includes.size) return records
    // Hono route() copies routes, even at "/". A subrequest here cannot run the host's middleware.
    const route = matchedRoutes(c)[c.req.routeIndex]

    if (!route || !app.routes.includes(route)) throw new HTTPException(403)
    const operations = c.var.getDatastore().getScopedOperations(Controller.resolveTenantScope(c))

    for (const [target, links] of Map.groupBy(includes, ([, link]) => link.target)) {
      const ids = new Set<string>()

      for (const [, { field }] of links) {
        for (const output of outputs) {
          const id = output[field]

          if (typeof id === 'string') ids.add(id)
        }
      }

      if (!ids.size && (await this.policies.get(target)?.(c, 'read')) !== true) throw new HTTPException(403)
      const rows = ids.size ? await operations.getByIds(target.name, [...ids]) : new Map<string, DatastoreRecord>()
      const related = new Map<string, Data>()
      const paths = await itemPaths(operations, target, rows)

      for (const id of ids) {
        const row = rows.get(id)
        const path = paths.get(id)

        if (!row || !path) throw new RecordNotFoundError()
        related.set(id, await this.#read(app, c, target, row, path))
      }

      for (const [index, output] of outputs.entries()) {
        const record = records[index]

        if (!record) throw new OutputValidationError()

        for (const [name, { field, fields }] of links) {
          const id = output[field]
          const item = typeof id === 'string' ? related.get(id) : undefined

          record[name] = item ? selectFields(item, fields) : null
        }
      }
    }

    return records
  }
}
