import type { Collection, QueryParams } from '#collections'
import type { DatastoreOperations, DatastoreRecord, DatastoreScope } from '#datastores'
import type { RequestContext } from '#middleware'
import type { ResourceModel } from '#models'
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

/**
 * Run the collection's usual GET override for a record already fetched in a batch. Keep the record
 * private to this request context and remove it when the override finishes, even if the read fails.
 *
 * Copy the ancestor IDs before handing them to the override. If it changes the object before calling
 * the base controller, the original route still determines which record can be reused.
 */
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

  /** Scope datastore access per request so the shared controller never retains a tenant. */
  protected getScopedOperations(c: RequestContext) {
    return c.var.getDatastore().getScopedOperations(ResourceController.resolveTenantScope(c))
  }

  /**
   * Walk from the immediate parent up to the root using the current owner's datastore. A booking can
   * exist at one location while the requested path names another. Check each stored link against the
   * next ID in the path to reject that combination.
   *
   * Return only the immediate parent link because that is the field stored on the child. The other IDs
   * establish that the full path is valid.
   */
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

  /**
   * An override may call the base controller with different arguments. A different record, collection
   * or tenant requires a fresh scoped lookup. For the same record, reject a missing or changed ancestor
   * because a fresh lookup by ID alone cannot prove the original path still matches.
   */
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
