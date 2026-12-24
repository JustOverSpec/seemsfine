import { HTTPException } from 'hono/http-exception'

import type { DatastoreScope } from '#datastores'
import type { Domain, RequestContext } from '#middleware'
import type { QueryParams } from '#models'
import type { Collection } from '#server'
import { OutputValidationError } from '#errors'
import { getConfig } from '#services'
import { listPage } from '#web'
import { Records } from './records.ts'

export class Controller {
  /** Resolve ownership from the trusted domain, including when an application overrides an operation. */
  static scope<D extends Domain>(c: RequestContext<D>): DatastoreScope {
    if (getConfig().deploymentMode === 'SOLO') return { solo: true }
    const tenantId = c.var.domain?.tenantId

    if (typeof tenantId !== 'string' || !tenantId.trim() || tenantId.includes('\0') || !tenantId.isWellFormed())
      throw new HTTPException(403)

    return { tenantId }
  }

  /** Apply the collection's output policy even when a custom operation supplies the record. */
  static async output(collection: Collection, record: object) {
    const result = await collection.outputValidator.safeParseAsync(record)

    if (!result.success) throw new OutputValidationError()

    return result.data
  }

  /** Bind storage on demand without retaining request state on the controller. */
  private records<D extends Domain>(c: RequestContext<D>, collection: Collection) {
    return new Records(collection, c.var.getDatastore().scope(Controller.scope(c)))
  }

  /** Validate and store a resource with server-managed fields. */
  async create<D extends Domain>(c: RequestContext<D>, collection: Collection, input: unknown) {
    return this.records(c, collection).create(input)
  }

  /** Return a resource owned by the current domain. */
  async get<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string) {
    return this.records(c, collection).get(id)
  }

  /** Return the requested records and their total before pagination. */
  async list<D extends Domain>(c: RequestContext<D>, collection: Collection, query: QueryParams) {
    return this.records(c, collection).list(listPage(query))
  }

  /** Apply a partial update to a resource in the current domain. */
  async update<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string, input: unknown) {
    return this.records(c, collection).update(id, input)
  }

  /** Delete a resource in the current domain. */
  async delete<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string) {
    await this.records(c, collection).delete(id)
  }
}
