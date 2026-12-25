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

// Allow plain and generic overrides without requiring every server to supply a specific domain.
type ControllerContext<D extends Domain> = RequestContext | RequestContext<D>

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

export class Controller<M extends ResourceModel = ResourceModel> {
  /** Keep the collection configuration shared and resolve request-specific state from the context. */
  constructor(readonly collection: Collection<M>) {}

  /** Resolve ownership from the trusted domain, including when an application overrides an operation. */
  static scope<D extends Domain>(c: ControllerContext<D>): DatastoreScope {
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
  #operations<D extends Domain>(c: ControllerContext<D>) {
    return c.var.getDatastore().scope(Controller.scope(c))
  }

  /** Validate and store a resource with server-managed fields. */
  async create<D extends Domain>(c: ControllerContext<D>, input: unknown) {
    const operations = this.#operations(c)
    const now = new Date().toISOString()
    const managed = { id: crypto.randomUUID(), createdAt: now, updatedAt: now }
    const { record } = await this.#parse(input, managed)

    await operations.create(this.collection.name, record)

    return record as z.output<M>
  }

  /** Return a resource owned by the current domain. */
  async get<D extends Domain>(c: ControllerContext<D>, id: string) {
    const stored = await this.#operations(c).get(this.collection.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    return this.#fields(stored)
  }

  /** Return the requested records and their total before pagination. */
  async list<D extends Domain>(c: ControllerContext<D>, query: QueryParams) {
    const { records, total } = await this.#operations(c).list(this.collection.name, listPage(query))

    return { records: records.map((record) => this.#fields(record)), total }
  }

  /**
   * Validate the whole record but replace only submitted fields so untouched transforms never run twice.
   * Keep the original snapshot for the datastore to detect concurrent writes during validation.
   */
  async update<D extends Domain>(c: ControllerContext<D>, id: string, input: unknown) {
    const operations = this.#operations(c)
    const stored = await operations.get(this.collection.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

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

  /** Delete a resource in the current domain. */
  async delete<D extends Domain>(c: ControllerContext<D>, id: string) {
    const deleted = await this.#operations(c).delete(this.collection.name, recordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Project persisted output without reapplying transforms or exposing legacy fields. */
  #fields(record: object) {
    return Object.fromEntries(
      Object.entries(record).filter(([field]) => Object.hasOwn(this.collection.schema.shape, field)),
    ) as z.output<M>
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
}
