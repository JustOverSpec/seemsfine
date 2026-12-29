import { HTTPException } from 'hono/http-exception'
import { matchedRoutes } from 'hono/route'
import { z } from 'zod'

import type { Collection } from '#collections'
import type { ParentIds } from '#controllers'
import type { DatastoreOperations, DatastoreRecord } from '#datastores'
import type { RequestContext } from '#middleware'
import type { Selection } from '#web/query-params'
import type { FineServer } from './server.ts'
import { Controller } from '#controllers'
import { RecordNotFoundError } from '#errors'
import { ResourceResponse, selectFields } from '#web/response'
import { readIncluded } from '../controllers/resource-controller.ts'

type Data = Record<string, unknown>

type Read = {
  target: Collection
  tenantId?: string
  record: DatastoreRecord
  handled: boolean
}

const idSchema = z.uuid()

/**
 * Reconstruct each target's GET path from its stored ancestry. The source route may have different
 * parents, so copying its parameters could dispatch a valid record through the wrong hierarchy.
 *
 * Keep both maps keyed by the original target ID as we climb the tree. Each row supplies its immediate
 * parent's ID. Fetch that level in one batch only if another ancestor is needed to fill the path.
 * Check IDs before inserting them into URLs so malformed stored values cannot alter the route.
 */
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

/**
 * Batch the storage reads for a page, then dispatch each distinct target through its normal GET route.
 * This keeps middleware, controller overrides and field selection in the same order as a direct read.
 *
 * Associate each prefetched row with the exact Request passed back to Hono. Only that request can
 * consume the row, even when several inclusions of the same URL overlap. Keeping the row outside
 * context variables also keeps raw stored fields out of application middleware.
 */
export class Inclusion {
  readonly #requests = new WeakMap<Request, Read>()

  /**
   * Ordinary GETs go straight to the controller. An internal GET resolves the host again, so check
   * the owner as well as the collection and ID before handing over the prefetched row. A hostname
   * can move to another tenant between the batch lookup and this dispatch.
   */
  get(c: RequestContext, target: Collection, id: string, parents: ParentIds) {
    const read = this.#requests.get(c.req.raw)

    if (!read) return target.controller.get(c, id, parents)
    if (read.target !== target || read.record.id !== id || read.tenantId !== Controller.resolveTenantScope(c).tenantId)
      throw new HTTPException(403)
    read.handled = true

    return readIncluded(c, target, read.record, parents)
  }

  /**
   * Re-enter the server with the caller's host and credentials so the target's middleware runs.
   * Clear the source query to prevent recursive includes and leave the full visible record available
   * for aliases that select different fields. Release the association even when dispatch fails.
   */
  async #read(app: FineServer, c: RequestContext, target: Collection, record: DatastoreRecord, path: string) {
    const url = new URL(c.req.url)

    url.pathname = path
    url.search = ''
    const headers = new Headers(c.req.raw.headers)

    // Keep caller credentials, but drop headers that could turn a target GET into a partial or bodyless response.
    for (const key of [...headers.keys()]) {
      if (key.startsWith('if-') || ['range', 'accept-encoding', 'content-length', 'transfer-encoding'].includes(key))
        headers.delete(key)
    }
    const request = new Request(url.href, { headers })
    const read = { target, tenantId: Controller.resolveTenantScope(c).tenantId, record, handled: false }

    this.#requests.set(request, read)
    try {
      const response = await app.request(request, undefined, c.env)

      if (response.status >= 500) throw new HTTPException(500)
      // Require the target handler to run because middleware can return 200 without retrieving a record.
      if (!read.handled || response.status !== 200) throw new HTTPException(403)

      return ResourceResponse.parse(await response.json()).data
    } finally {
      this.#requests.delete(request)
    }
  }

  /**
   * Group links by target collection before collecting IDs across the page. For example, two aliases
   * for the same person can share a single GET even if one selects a name and the other selects an email.
   * Apply each alias's fieldset only when attaching the result to its source record.
   *
   * An absent or null link expands to null. A stored ID whose target has disappeared fails the request
   * so callers can distinguish broken relationships from deliberately empty ones.
   */
  async expand(app: FineServer, c: RequestContext, { fields, includes }: Selection, outputs: Data[]) {
    // Keep the full output for link lookup so hiding a foreign key in the fieldset still allows inclusion.
    const records = outputs.map((output) => selectFields(output, fields))

    if (!includes.size) return records
    // Reject copied routes because internal GET requests would bypass the outer Hono app’s middleware.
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

        if (!record) throw new HTTPException(500)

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
