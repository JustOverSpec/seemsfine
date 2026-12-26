import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { DatastoreScope, GenericOperations } from '#datastores'
import type { Domain, RequestContext } from '#middleware'
import type { QueryInput } from '#models'
import type { Collection, ResourceModel } from '#server'
import { DatastoreRecord } from '#datastores'
import { ConstraintViolationError, InputValidationError, OutputValidationError, RecordNotFoundError } from '#errors'
import { getConfig } from '#services'
import { listPage, resolveListQuery } from '#web'

// Allow plain and generic overrides without requiring every server to supply a specific domain.
type ControllerContext<D extends Domain> = RequestContext | RequestContext<D>

export type ParentIds = Readonly<Record<string, string>>

type Parent = { field: string; value: string }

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
  prefetched.set(c, { collection, record, tenantId: Controller.scope(c).tenantId, parents: { ...parents } })

  try {
    return await collection.controller.get(c, record.id, parents)
  } finally {
    prefetched.delete(c)
  }
}

/** Treat invalid IDs as missing so datastore binding errors never reach callers. */
function recordId(id: string | undefined) {
  if (!id || !DatastoreRecord.safeParse({ id }).success) throw new RecordNotFoundError()

  return id
}

/** Report the first invalid field so callers can correct input without seeing internal schema details. */
async function validate(schema: z.ZodObject, input: object) {
  const parsed = await schema.strict().safeParseAsync(input)

  if (!parsed.success) {
    const error = new InputValidationError(422, 'validation error', { path: parsed.error.issues[0]?.path })

    error.cause = parsed.error
    throw error
  }

  return parsed.data
}

export class Controller<M extends ResourceModel = ResourceModel> {
  /** Share only collection settings so concurrent requests cannot inherit each other’s state. */
  constructor(readonly collection: Collection<M>) {}

  /** Derive tenant scope from the trusted domain so callers cannot choose another tenant. */
  static scope<D extends Domain>(c: ControllerContext<D>): DatastoreScope {
    if (getConfig().deploymentMode === 'SOLO') return { solo: true }
    const tenantId = c.var.domain?.tenantId

    if (typeof tenantId !== 'string' || !tenantId.trim() || tenantId.includes('\0') || !tenantId.isWellFormed())
      throw new HTTPException(403)

    return { tenantId }
  }

  /** Validate output so custom operations cannot expose fields the collection hides. */
  static async output(collection: Collection, record: object) {
    const result = await collection.outputValidator.safeParseAsync(record)

    if (!result.success) throw new OutputValidationError()

    return result.data
  }

  /** Scope datastore access per request so the shared controller never retains a tenant. */
  #operations<D extends Domain>(c: ControllerContext<D>) {
    return c.var.getDatastore().scope(Controller.scope(c))
  }

  /** Verify the full chain so an existing parent cannot be used under an unrelated ancestor. */
  async #resolveParent(operations: GenericOperations, parents: ParentIds) {
    let link: Parent | undefined
    let child: Collection = this.collection

    while (child.parent && child.parentIdField) {
      const id = recordId(parents[child.parentIdField])
      const parent = await operations.get(child.parent.name, id)
      const ancestor = child.parent.parentIdField

      if (!parent || (ancestor && parent[ancestor] !== parents[ancestor])) throw new RecordNotFoundError()
      link ??= { field: child.parentIdField, value: id }
      child = child.parent
    }

    return link
  }

  /** Assign IDs, timestamps and the verified parent before saving so clients cannot supply them. */
  async create<D extends Domain>(c: ControllerContext<D>, input: unknown, parents: ParentIds = {}) {
    const operations = this.#operations(c)
    const now = new Date().toISOString()
    const parent = await this.#resolveParent(operations, parents)
    const managed = {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...(parent && { [parent.field]: parent.value }),
    }
    const { record } = await this.#parse(input, managed)

    await operations.create(this.collection.name, record)

    return record as z.output<M>
  }

  /** Check parent membership because a tenant-wide ID lookup can find a child of another parent. */
  async #getRecord(operations: GenericOperations, id: string, parent: Parent | undefined) {
    const record = await operations.get(this.collection.name, recordId(id))

    if (!record || (parent && record[parent.field] !== parent.value)) throw new RecordNotFoundError()

    return record
  }

  /** Read within the requested ancestry and reuse matching included records to avoid per-item lookups. */
  async get<D extends Domain>(c: ControllerContext<D>, id: string, parents: ParentIds = {}) {
    const included = prefetched.get(c)

    if (
      included &&
      included.collection === this.collection &&
      included.record.id === id &&
      included.tenantId === Controller.scope(c).tenantId
    ) {
      for (const [field, value] of Object.entries(included.parents)) {
        if (parents[field] !== value) throw new RecordNotFoundError()
      }

      return this.#fields(included.record)
    }

    const operations = this.#operations(c)
    const parent = await this.#resolveParent(operations, parents)
    const record = await this.#getRecord(operations, id, parent)

    return this.#fields(record)
  }

  /**
   * Resolve partial queries so direct calls use the same defaults as registered routes.
   * Apply the parent filter before pagination so totals count only matching children.
   */
  async list<D extends Domain>(c: ControllerContext<D>, input: QueryInput = {}, parents: ParentIds = {}) {
    const operations = this.#operations(c)
    const query = resolveListQuery(input, this.collection.comparableFields)
    const parent = await this.#resolveParent(operations, parents)
    const page = listPage(query)

    if (parent) page.filters = [...query.filters, parent]
    const { records, total } = await operations.list(this.collection.name, page)

    return { records: records.map((record) => this.#fields(record)), total }
  }

  /**
   * Validate the whole record but replace only submitted fields so untouched transforms never run twice.
   * Keep the original snapshot for the datastore to detect concurrent writes during validation.
   */
  async update<D extends Domain>(c: ControllerContext<D>, id: string, input: unknown, parents: ParentIds = {}) {
    const operations = this.#operations(c)
    const parent = await this.#resolveParent(operations, parents)
    const stored = await this.#getRecord(operations, id, parent)

    const managed = { id, createdAt: stored.createdAt, updatedAt: new Date().toISOString() }
    const previous = structuredClone(this.#fields(stored))
    const { record: parsed, fields } = await this.#parse(input, managed, previous)
    const updated: DatastoreRecord = { ...stored, updatedAt: managed.updatedAt }

    for (const field of fields) {
      if (parsed[field] !== undefined) updated[field] = parsed[field]
      else delete updated[field]
    }

    if (!(await operations.update(this.collection.name, updated, stored))) {
      throw new ConstraintViolationError(409, 'the record changed during the update')
    }

    return this.#fields(updated)
  }

  /** Verify membership before deleting a child because the datastore deletes by tenant and ID alone. */
  async delete<D extends Domain>(c: ControllerContext<D>, id: string, parents: ParentIds = {}) {
    const operations = this.#operations(c)
    const parent = await this.#resolveParent(operations, parents)

    if (parent) await this.#getRecord(operations, id, parent)
    const deleted = await operations.delete(this.collection.name, recordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Select current schema fields so legacy data stays hidden and stored values are never transformed twice. */
  #fields(record: object) {
    return Object.fromEntries(
      Object.entries(record).filter(([field]) => Object.hasOwn(this.collection.schema.shape, field)),
    ) as z.output<M>
  }

  /** Validate the merged record so partial updates respect cross-field rules and cannot replace managed fields. */
  async #parse(input: unknown, managed: object, previous?: object) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputValidationError()

    const fields = Object.keys(input)

    for (const field of fields) {
      if (
        Object.hasOwn(managed, field) ||
        field === this.collection.parentIdField ||
        !Object.hasOwn(this.collection.schema.shape, field)
      ) {
        throw new InputValidationError(422, 'validation error', { path: [field] })
      }
    }

    const { schema } = this.collection
    const validator = this.collection.inputOverride(previous ? 'update' : 'create')
    let changes = input

    // Already parsed fields and untouched stored values must survive the model's whole-record
    // checks without another trip through their input transforms.
    const normalized = Object.keys(previous ?? {}).filter(
      (key) => !fields.includes(key) && !Object.hasOwn(managed, key),
    )

    if (validator) {
      const shape: z.ZodRawShape = schema.shape
      const validated = await validate(validator, input)

      changes = previous ? Object.fromEntries(fields.map((key) => [key, validated[key]])) : validated

      for (const key of Object.keys(changes)) {
        const field = validator.shape[key]

        if (
          field === shape[key] ||
          (validated[key] !== undefined && field instanceof z.ZodOptional && field.unwrap() === shape[key])
        ) {
          normalized.push(key)
        }
      }
    }

    const model = normalized.length
      ? schema.safeExtend(Object.fromEntries(normalized.map((key) => [key, z.unknown()])))
      : schema
    const parsed = await validate(model, { ...previous, ...changes, ...managed })
    const record = DatastoreRecord.safeParse({ ...this.#fields(parsed), ...managed })

    if (!record.success) throw new InputValidationError()

    return { record: record.data, fields }
  }
}
