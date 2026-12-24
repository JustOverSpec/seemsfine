import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { DatastoreScope } from '#datastores'
import type { Domain, RequestContext } from '#middleware'
import type { QueryParams } from '#models'
import type { Collection, ResourceModel } from '#server'
import { DatastoreRecord } from '#datastores'
import { ConstraintViolationError, InputValidationError, OutputValidationError, RecordNotFoundError } from '#errors'
import { getConfig } from '#services'
import { listPage } from '#web'

/** An unrepresentable ID can never match a record. Keep the datastore's binding errors out of the API. */
function recordId(id: string) {
  if (!DatastoreRecord.safeParse({ id }).success) throw new RecordNotFoundError()

  return id
}

/** Translate Zod issues to the HTTP validation error. */
async function validate(schema: z.ZodObject, input: object) {
  const parsed = await schema.strict().safeParseAsync(input)

  if (!parsed.success) {
    const error = new InputValidationError(422, 'validation error', { path: parsed.error.issues[0]?.path })

    error.cause = parsed.error
    throw error
  }

  return parsed.data
}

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

  /** Resolve operations for this request without retaining the owner on the shared controller. */
  #operations<D extends Domain>(c: RequestContext<D>) {
    return c.var.getDatastore().scope(Controller.scope(c))
  }

  /** Validate and store a resource with server-managed fields. */
  async create<D extends Domain>(c: RequestContext<D>, collection: Collection, input: unknown) {
    const operations = this.#operations(c)
    const now = new Date().toISOString()
    const managed = { id: crypto.randomUUID(), createdAt: now, updatedAt: now }
    const { record } = await this.#parse(collection, input, managed)

    await operations.create(collection.name, record)

    return record as z.output<ResourceModel>
  }

  /** Return a resource owned by the current domain. */
  async get<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string) {
    const stored = await this.#operations(c).get(collection.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    return this.#fields(collection, stored)
  }

  /** Return the requested records and their total before pagination. */
  async list<D extends Domain>(c: RequestContext<D>, collection: Collection, query: QueryParams) {
    const { records, total } = await this.#operations(c).list(collection.name, listPage(query))

    return { records: records.map((record) => this.#fields(collection, record)), total }
  }

  /**
   * Validate the whole record but replace only submitted fields so untouched transforms never run twice.
   * Keep the original snapshot for the datastore to detect concurrent writes during validation.
   */
  async update<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string, input: unknown) {
    const operations = this.#operations(c)
    const stored = await operations.get(collection.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    const managed = { id, createdAt: stored.createdAt, updatedAt: new Date().toISOString() }
    const previous = structuredClone(this.#fields(collection, stored))
    const { record: parsed, fields } = await this.#parse(collection, input, managed, previous)
    const updated: DatastoreRecord = { ...stored, updatedAt: managed.updatedAt }

    for (const field of fields) {
      if (parsed[field] !== undefined) updated[field] = parsed[field]
      else delete updated[field]
    }

    if (!(await operations.update(collection.name, updated, stored))) {
      throw new ConstraintViolationError(409, 'the record changed during the update')
    }

    return this.#fields(collection, updated)
  }

  /** Delete a resource in the current domain. */
  async delete<D extends Domain>(c: RequestContext<D>, collection: Collection, id: string) {
    const deleted = await this.#operations(c).delete(collection.name, recordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Project persisted output without reapplying transforms or exposing legacy fields. */
  #fields(collection: Collection, record: object) {
    return Object.fromEntries(
      Object.entries(record).filter(([field]) => Object.hasOwn(collection.schema.shape, field)),
    ) as z.output<ResourceModel>
  }

  /** Validate the complete record, including model refinements. Reject client-supplied managed fields. */
  async #parse(collection: Collection, input: unknown, managed: object, previous?: object) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputValidationError()

    const fields = Object.keys(input)

    for (const field of fields) {
      if (Object.hasOwn(managed, field) || !Object.hasOwn(collection.schema.shape, field)) {
        throw new InputValidationError(422, 'validation error', { path: [field] })
      }
    }

    const { schema } = collection
    const validator = collection.inputOverride(previous ? 'update' : 'create')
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
    const record = DatastoreRecord.safeParse({ ...this.#fields(collection, parsed), ...managed })

    if (!record.success) throw new InputValidationError()

    return { record: record.data, fields }
  }
}
