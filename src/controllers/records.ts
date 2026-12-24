import { z } from 'zod'

import type { ListPage, ScopedRecords } from '#datastores'
import type { Collection, ResourceModel } from '#server'
import { DatastoreRecord } from '#datastores'
import { ConstraintViolationError, InputValidationError, RecordNotFoundError } from '#errors'

/** An unrepresentable ID can never match a record. Keep the datastore's binding errors out of the API. */
function recordId(id: string) {
  if (!DatastoreRecord.safeParse({ id }).success) throw new RecordNotFoundError()

  return id
}

/** Translate Zod issues to the existing HTTP and trusted-handle validation error. */
async function validate(schema: z.ZodObject, input: object) {
  const parsed = await schema.strict().safeParseAsync(input)

  if (!parsed.success) {
    const error = new InputValidationError(422, 'validation error', { path: parsed.error.issues[0]?.path })

    error.cause = parsed.error
    throw error
  }

  return parsed.data
}

// The HTTP controller and the existing trusted handle share one implementation of scoped operations.
export class Records<M extends ResourceModel> {
  /** Bind operations to the caller's scope for this request. */
  constructor(
    private readonly collection: Collection<M>,
    private readonly records: ScopedRecords,
  ) {}

  /** Project persisted output without reapplying transforms or exposing legacy fields. */
  #fields(record: object) {
    return Object.fromEntries(
      Object.entries(record).filter(([field]) => Object.hasOwn(this.collection.schema.shape, field)),
    ) as z.output<M>
  }

  /** Return one page and a matching total from the same snapshot. */
  async list(page: ListPage) {
    const { records, total } = await this.records.list(this.collection.name, page)

    return { records: records.map((record) => this.#fields(record)), total }
  }

  /** Delete a record or report a missing ID. */
  async delete(id: string): Promise<void> {
    const deleted = await this.records.delete(this.collection.name, recordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Look up a record in this owner's collection. */
  async get(id: string): Promise<z.output<M>> {
    const stored = await this.records.get(this.collection.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    return this.#fields(stored)
  }

  /** Validate the complete record, including model refinements. Reject client-supplied managed fields. */
  async #parse(input: unknown, managed: object, previous?: object) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputValidationError()

    const fields = Object.keys(input)

    for (const field of fields) {
      if (Object.hasOwn(managed, field) || !Object.hasOwn(this.collection.schema.shape, field)) {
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

  /** Validate the merged record but only replace supplied fields, avoiding repeated transforms on the others. */
  async update(id: string, input: unknown): Promise<z.output<M>> {
    const records = this.records
    const stored = await records.get(this.collection.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    const managed = { id, createdAt: stored.createdAt, updatedAt: new Date().toISOString() }
    const previous = structuredClone(this.#fields(stored))
    const { record: parsed, fields } = await this.#parse(input, managed, previous)
    const updated: DatastoreRecord = { ...stored, updatedAt: managed.updatedAt }

    for (const field of fields) {
      if (parsed[field] !== undefined) updated[field] = parsed[field]
      else delete updated[field]
    }

    if (!(await records.update(this.collection.name, updated, stored))) {
      throw new ConstraintViolationError(409, 'the record changed during the update')
    }

    return this.#fields(updated)
  }

  /** Generate the managed fields and store the model's parsed output. */
  async create(input: unknown): Promise<z.output<M>> {
    const records = this.records
    const now = new Date().toISOString()
    const managed = { id: crypto.randomUUID(), createdAt: now, updatedAt: now }
    const { record } = await this.#parse(input, managed)

    await records.create(this.collection.name, record)

    return record as z.output<M>
  }
}
