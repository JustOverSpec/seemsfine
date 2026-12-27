import type { Collection, QueryParams, ResourceModel } from '#collections'
import type { DatastoreOperations, DatastoreRecord, DatastoreScope } from '#datastores'
import type { RequestContext } from '#middleware'
import type { Parent, ParentIds } from './base-controller.ts'
import { RecordNotFoundError } from '#errors'
import { config } from '#services'
import { requireTenantId } from '../web/middleware/domain.ts'
import { BaseController, requireRecordId } from './base-controller.ts'

type Prefetched = {
  collection: Collection
  record: DatastoreRecord
  tenantId?: string
  parents: ParentIds
}

const prefetched = new WeakMap<object, Prefetched>()

/** Snapshot the authorized parents so an override cannot reuse the prefetched record under another ancestor. */
export async function readIncluded(
  c: RequestContext,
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
  /** Derive tenant scope from the registered tenant so callers cannot choose another tenant. */
  static resolveTenantScope(c: RequestContext): DatastoreScope {
    if (config.deploymentMode === 'SOLO') return { solo: true }

    return { tenantId: requireTenantId(c) }
  }

  /** Resolve tenant scope under the original method name so existing controllers can keep calling scope(). */
  static scope(c: RequestContext) {
    return ResourceController.resolveTenantScope(c)
  }

  /** Validate output under the original method name so existing controllers retain the same field protections. */
  static output(collection: Collection, record: object) {
    return BaseController.validateOutput(collection, record)
  }

  /** Scope datastore access per request so the shared controller never retains a tenant. */
  protected getScopedOperations(c: RequestContext) {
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

  /** Treat a parent mismatch as missing so a tenant-wide lookup cannot reveal another parent’s child. */
  protected assertRecordBelongsToParent(record: DatastoreRecord, parent?: Parent) {
    if (parent && record[parent.field] !== parent.value) throw new RecordNotFoundError()
  }

  /** Filter before pagination so the total counts only this parent's children. */
  protected applyParentFilter(query: QueryParams, parent?: Parent) {
    if (!parent) return query

    return { ...query, filters: [...query.filters, parent] }
  }

  /** Recheck the batched record’s identity and scope so overrides cannot reuse it outside the authorized request. */
  #getVerifiedIncludedRecord(c: RequestContext, id: string, parents: ParentIds) {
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
  async get(c: RequestContext, id: string, parents: ParentIds = {}) {
    const included = this.#getVerifiedIncludedRecord(c, id, parents)

    if (included) return this.selectSchemaFields(included)

    return super.read(c, id, parents)
  }
}
