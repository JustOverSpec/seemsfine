import type { z } from 'zod'

import type { Collection, QueryInput, QueryParams } from '#collections'
import type { DatastoreOperations } from '#datastores'
import type { RequestContext } from '#middleware'
import type { ResourceModel } from '#models'
import { listPage, resolveListQuery } from '#collections/list-query'
import { DatastoreRecord, isIdentifier } from '#datastores/datastore'
import { ConstraintViolationError, InputValidationError, RecordNotFoundError } from '#errors'
import { TenantResource } from '#models'

export type ParentIds = Readonly<Record<string, string>>

export type Parent = { field: string; value: string }

/** Treat invalid IDs as missing so datastore binding errors never reach callers. */
export function requireRecordId(id: string | undefined) {
  if (!isIdentifier(id)) throw new RecordNotFoundError()

  return id
}

/**
 * Reject unknown top-level fields while leaving nested objects to their declared Zod schemas.
 * Keep the full Zod error as the cause for diagnostics. Return only the first field path and a safe title
 * because application error messages can contain private values.
 */
async function validate(schema: z.ZodObject, input: object) {
  const parsed = await schema.strict().safeParseAsync(input)

  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    // Check schema identity because an application can also define a lowercase field named domain.
    const title =
      issue?.code === 'invalid_format' &&
      issue.format === 'lowercase' &&
      issue.path.length === 1 &&
      issue.path[0] === 'domain' &&
      schema.shape.domain === TenantResource.shape.domain
        ? 'Tenant domains must be lowercase.'
        : 'validation error'
    const error = new InputValidationError(422, title, { path: issue?.path })

    error.cause = parsed.error
    throw error
  }

  return parsed.data
}

export abstract class BaseController<M extends ResourceModel> {
  /** Share only collection settings so concurrent requests cannot inherit each other’s state. */
  constructor(readonly collection: Collection<M>) {}

  /** Bind operations to the request’s owner so a shared controller cannot cross ownership boundaries. */
  protected abstract getScopedOperations(c: RequestContext): DatastoreOperations

  /** Verify every ancestor so a valid parent ID cannot expose children under an unrelated path. */
  protected abstract resolveAndVerifyParent(
    operations: DatastoreOperations,
    parents: ParentIds,
  ): Promise<Parent | undefined>

  /** Check parent membership because an owner-scoped ID lookup can also find another parent’s children. */
  protected abstract assertRecordBelongsToParent(record: DatastoreRecord, parent?: Parent): void

  /** Apply the parent filter before counting so pagination cannot reveal children of other parents. */
  protected abstract applyParentFilter(query: QueryParams, parent?: Parent): QueryParams

  /** Assign IDs, timestamps and the verified parent before saving so clients cannot supply them. */
  async create(c: RequestContext, input: unknown, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const now = new Date().toISOString()
    const parent = await this.resolveAndVerifyParent(operations, parents)
    const managed = {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...(parent && { [parent.field]: parent.value }),
    }
    const { record } = await this.#validateAndPrepareRecord(input, managed)

    await operations.create(this.collection.name, record)

    return record as z.output<M>
  }

  /** Read a single record without exposing fields from an older schema. */
  protected async read(c: RequestContext, id: string, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const parent = await this.resolveAndVerifyParent(operations, parents)
    const stored = await this.#getStoredRecord(operations, id, parent)

    return this.selectSchemaFields(stored)
  }

  /**
   * Resolve the caller's query before adding any filters required by the collection. An explicit enabled
   * filter lets a caller find disabled records, while a parent constraint always applies. Both filters must
   * reach the datastore before it counts or pages results to keep totals consistent with the visible rows.
   */
  async list(c: RequestContext, input: QueryInput = {}, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const query = resolveListQuery(input, this.collection.comparableFields)
    const parent = await this.resolveAndVerifyParent(operations, parents)

    if (!query.filters.some(({ field }) => field === 'enabled')) query.filters.push({ field: 'enabled', value: true })
    const page = listPage(this.applyParentFilter(query, parent))
    const { records, total } = await operations.list(this.collection.name, page)

    return { records: records.map((record) => this.selectSchemaFields(record)), total }
  }

  /**
   * Validate the patch against the current model fields so a rule can compare a changed quantity with an
   * unchanged limit. Copy only submitted fields back onto the stored record. This preserves legacy fields
   * and prevents defaults from overwriting values the caller left alone.
   *
   * Keep the original snapshot for the datastore to compare at write time. Another request can change
   * the record while an asynchronous refinement runs. A mismatch must fail this patch with a conflict.
   */
  async update(c: RequestContext, id: string, input: unknown, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const parent = await this.resolveAndVerifyParent(operations, parents)
    const stored = await this.#getStoredRecord(operations, id, parent)
    const managed = { id, createdAt: stored.createdAt, updatedAt: new Date().toISOString() }
    const previous = this.selectSchemaFields(stored)
    const { record: parsed, fields } = await this.#validateAndPrepareRecord(input, managed, previous)
    const updated: DatastoreRecord = { ...stored, updatedAt: managed.updatedAt }

    for (const field of fields) {
      if (parsed[field] !== undefined) updated[field] = parsed[field]
      else delete updated[field]
    }

    if (!(await operations.update(this.collection.name, updated, stored))) {
      throw new ConstraintViolationError(409, 'the record changed during the update')
    }

    return this.selectSchemaFields(updated)
  }

  /** Check deletion opt-in and parent membership so direct calls cannot bypass the route restrictions. */
  async delete(c: RequestContext, id: string, parents: ParentIds = {}) {
    if (!this.collection.deletable) throw new RecordNotFoundError()
    const operations = this.getScopedOperations(c)
    const parent = await this.resolveAndVerifyParent(operations, parents)

    if (parent) await this.#getStoredRecord(operations, id, parent)
    const deleted = await operations.delete(this.collection.name, requireRecordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Check parent membership and keep the full snapshot so updates can detect even changes to legacy fields. */
  async #getStoredRecord(operations: DatastoreOperations, id: string, parent?: Parent) {
    const record = await operations.get(this.collection.name, requireRecordId(id))

    if (!record) throw new RecordNotFoundError()
    this.assertRecordBelongsToParent(record, parent)

    return record
  }

  /** Select declared fields to keep removed data private and default older records to enabled. */
  protected selectSchemaFields(record: object) {
    return Object.fromEntries(
      Object.entries({ enabled: true, ...record }).filter(([field]) =>
        Object.hasOwn(this.collection.schema.shape, field),
      ),
    ) as z.output<M>
  }

  /**
   * Capture the submitted keys before any asynchronous validation. A custom input validator can narrow
   * what a caller may send, but it cannot make a managed field writable or add fields to a patch.
   *
   * Run the full model checks after merging the stored values, accepted changes and server fields. Then
   * check that the result can be stored as JSON. Return the original key list alongside the validated record
   * so PATCH can distinguish submitted values from defaults.
   */
  async #validateAndPrepareRecord(input: unknown, managed: object, previous?: object) {
    // Startup caches the declaration check. A direct write to an unregistered collection runs it once here.
    this.collection.ensureInputSchemasReady()
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputValidationError()

    const fields = Object.keys(input)
    const action = previous ? 'update' : 'create'
    const { schema, createInputValidator, updateInputValidator } = this.collection
    const validator = action === 'create' ? createInputValidator : updateInputValidator

    for (const field of fields) {
      if (!Object.hasOwn(validator.shape, field))
        throw new InputValidationError(422, 'validation error', { path: [field] })
    }

    let changes = input

    if (this.collection.hasInputOverride(action)) {
      const validated = await validate(validator, input)

      // An override can supply defaults on create, but PATCH changes only the fields the caller sent.
      changes = previous ? Object.fromEntries(fields.map((key) => [key, validated[key]])) : validated
    }

    const parsed = await validate(schema, { ...previous, ...changes, ...managed })
    const record = DatastoreRecord.safeParse({ ...this.selectSchemaFields(parsed), ...managed })

    if (!record.success) throw new InputValidationError()

    return { record: record.data, fields }
  }
}
