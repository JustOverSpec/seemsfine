import { z } from 'zod'

import type { DatastoreOperations } from '#datastores'
import type { Domain, RequestContext } from '#middleware'
import type { QueryInput, QueryParams } from '#models'
import type { Collection, ResourceModel } from '#server'
import { DatastoreRecord, isIdentifier } from '#datastores/datastore'
import { ConstraintViolationError, InputValidationError, OutputValidationError, RecordNotFoundError } from '#errors'
import { listPage, resolveListQuery } from '#web'

// Allow plain and generic overrides without requiring every server to supply a specific domain.
export type ControllerContext<D extends Domain> = RequestContext | RequestContext<D>

export type ParentIds = Readonly<Record<string, string>>

export type Parent = { field: string; value: string }

/** Treat invalid IDs as missing so datastore binding errors never reach callers. */
export function requireRecordId(id: string | undefined) {
  if (!isIdentifier(id)) throw new RecordNotFoundError()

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

export abstract class BaseController<M extends ResourceModel> {
  /** Share only collection settings so concurrent requests cannot inherit each other’s state. */
  constructor(readonly collection: Collection<M>) {}

  /** Limit every operation to the tenant identified by this request. */
  protected abstract getScopedOperations<D extends Domain>(c: ControllerContext<D>): DatastoreOperations

  /** Verify the hierarchy before using the immediate parent to constrain a read or write. */
  protected abstract resolveAndVerifyParent(
    operations: DatastoreOperations,
    parents: ParentIds,
  ): Promise<Parent | undefined>

  /** Reject records found by ID under a different parent. */
  protected abstract assertRecordBelongsToParent(record: DatastoreRecord, parent?: Parent): void

  /** Restrict the query to the parent before the datastore counts records. */
  protected abstract applyParentFilter(query: QueryParams, parent?: Parent): QueryParams

  /** Validate output so custom operations cannot expose fields the collection hides. */
  static async validateOutput(collection: Collection, record: object) {
    const result = await collection.outputValidator.safeParseAsync(record)

    if (!result.success) throw new OutputValidationError()

    return result.data
  }

  /** Assign IDs, timestamps and the verified parent before saving so clients cannot supply them. */
  async create<D extends Domain>(c: ControllerContext<D>, input: unknown, parents: ParentIds = {}) {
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
  protected async read<D extends Domain>(c: ControllerContext<D>, id: string, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const parent = await this.resolveAndVerifyParent(operations, parents)
    const stored = await this.#getStoredRecord(operations, id, parent)

    return this.selectSchemaFields(stored)
  }

  /** Resolve partial queries so direct calls use the same defaults as registered routes. */
  async list<D extends Domain>(c: ControllerContext<D>, input: QueryInput = {}, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const query = resolveListQuery(input, this.collection.comparableFields)
    const parent = await this.resolveAndVerifyParent(operations, parents)
    const page = listPage(this.applyParentFilter(query, parent))
    const { records, total } = await operations.list(this.collection.name, page)

    return { records: records.map((record) => this.selectSchemaFields(record)), total }
  }

  /**
   * Validate the whole record but replace only submitted fields so untouched transforms never run twice.
   * Keep the original snapshot for the datastore to detect concurrent writes during validation.
   */
  async update<D extends Domain>(c: ControllerContext<D>, id: string, input: unknown, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const parent = await this.resolveAndVerifyParent(operations, parents)
    const stored = await this.#getStoredRecord(operations, id, parent)
    const managed = { id, createdAt: stored.createdAt, updatedAt: new Date().toISOString() }
    const previous = structuredClone(this.selectSchemaFields(stored))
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

  /** Verify membership before deleting a child because the datastore deletes by tenant and ID alone. */
  async delete<D extends Domain>(c: ControllerContext<D>, id: string, parents: ParentIds = {}) {
    const operations = this.getScopedOperations(c)
    const parent = await this.resolveAndVerifyParent(operations, parents)

    if (parent) await this.#getStoredRecord(operations, id, parent)
    const deleted = await operations.delete(this.collection.name, requireRecordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Keep the full stored snapshot for updates and verify membership before returning it. */
  async #getStoredRecord(operations: DatastoreOperations, id: string, parent?: Parent) {
    const record = await operations.get(this.collection.name, requireRecordId(id))

    if (!record) throw new RecordNotFoundError()
    this.assertRecordBelongsToParent(record, parent)

    return record
  }

  /** Select current schema fields so legacy data stays hidden and stored values are never transformed twice. */
  protected selectSchemaFields(record: object) {
    return Object.fromEntries(
      Object.entries(record).filter(([field]) => Object.hasOwn(this.collection.schema.shape, field)),
    ) as z.output<M>
  }

  /** Validate the merged record so partial updates respect cross-field rules and cannot replace managed fields. */
  async #validateAndPrepareRecord(input: unknown, managed: object, previous?: object) {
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
    const record = DatastoreRecord.safeParse({ ...this.selectSchemaFields(parsed), ...managed })

    if (!record.success) throw new InputValidationError()

    return { record: record.data, fields }
  }
}
