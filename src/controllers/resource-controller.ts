import { HTTPException } from 'hono/http-exception'

import type { DatastoreOperations, DatastoreRecord, DatastoreScope } from '#datastores'
import type { Domain, RequestContext } from '#middleware'
import type { QueryParams } from '#models'
import type { Collection, ResourceModel } from '#server'
import type { ControllerContext, Parent, ParentIds } from './base-controller.ts'
import { isIdentifier } from '#datastores/datastore'
import { RecordNotFoundError } from '#errors'
import { getConfig } from '#services'
import { BaseController, requireRecordId } from './base-controller.ts'

type Prefetched = {
  collection: Collection
  record: DatastoreRecord
  tenantId?: string
  parents: ParentIds
}

const prefetched = new WeakMap<object, Prefetched>()

/** Snapshot the authorized parents so an override cannot reuse the prefetched record under another ancestor. */
export async function readIncluded<D extends Domain>(
  c: RequestContext<D>,
  collection: Collection,
  record: DatastoreRecord,
  parents: ParentIds,
) {
  prefetched.set(c, {
    collection,
    record,
    tenantId: ResourceController.resolveTenantScope(c).tenantId,
    parents: { ...parents },
  })

  try {
    return await collection.controller.get(c, record.id, parents)
  } finally {
    prefetched.delete(c)
  }
}

export class ResourceController<M extends ResourceModel = ResourceModel> extends BaseController<M> {
  /** Derive tenant scope from the trusted domain so callers cannot choose another tenant. */
  static resolveTenantScope<D extends Domain>(c: ControllerContext<D>): DatastoreScope {
    if (getConfig().deploymentMode === 'SOLO') return { solo: true }
    const tenantId = c.var.domain?.tenantId

    if (!isIdentifier(tenantId)) throw new HTTPException(403)

    return { tenantId }
  }

  /** Keep the original scope helper available to existing applications. */
  static scope<D extends Domain>(c: ControllerContext<D>) {
    return ResourceController.resolveTenantScope(c)
  }

  /** Keep the original output helper available to existing applications. */
  static output(collection: Collection, record: object) {
    return BaseController.validateOutput(collection, record)
  }

  /** Scope datastore access per request so the shared controller never retains a tenant. */
  protected getScopedOperations<D extends Domain>(c: ControllerContext<D>) {
    return c.var.getDatastore().getScopedOperations(ResourceController.resolveTenantScope(c))
  }

  /** Verify the full chain so an existing parent cannot be used under an unrelated ancestor. */
  protected async resolveAndVerifyParent(operations: DatastoreOperations, parents: ParentIds) {
    let link: Parent | undefined
    let child: Collection = this.collection

    while (child.parent && child.parentIdField) {
      const id = requireRecordId(parents[child.parentIdField])
      const parent = await operations.get(child.parent.name, id)
      const ancestor = child.parent.parentIdField

      if (!parent || (ancestor && parent[ancestor] !== parents[ancestor])) throw new RecordNotFoundError()
      link ??= { field: child.parentIdField, value: id }
      child = child.parent
    }

    return link
  }

  /** A tenant-wide lookup may return a record belonging to a different parent. */
  protected assertRecordBelongsToParent(record: DatastoreRecord, parent?: Parent) {
    if (parent && record[parent.field] !== parent.value) throw new RecordNotFoundError()
  }

  /** Filter before pagination so the total counts only this parent's children. */
  protected applyParentFilter(query: QueryParams, parent?: Parent) {
    if (!parent) return query

    return { ...query, filters: [...query.filters, parent] }
  }

  /** Only reuse a batched read for the collection, tenant and ancestors that authorized it. */
  #getVerifiedIncludedRecord<D extends Domain>(c: ControllerContext<D>, id: string, parents: ParentIds) {
    const included = prefetched.get(c)

    if (
      !included ||
      included.collection !== this.collection ||
      included.record.id !== id ||
      included.tenantId !== ResourceController.resolveTenantScope(c).tenantId
    )
      return

    for (const [field, value] of Object.entries(included.parents)) {
      if (parents[field] !== value) throw new RecordNotFoundError()
    }

    return included.record
  }

  /** Read within the requested ancestry and reuse matching included records to avoid per-item lookups. */
  async get<D extends Domain>(c: ControllerContext<D>, id: string, parents: ParentIds = {}) {
    const included = this.#getVerifiedIncludedRecord(c, id, parents)

    if (included) return this.selectSchemaFields(included)

    return super.read(c, id, parents)
  }
}
