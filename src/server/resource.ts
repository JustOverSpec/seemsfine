import { z } from 'zod'

import type { Datastore, ListPage } from '#datastores'
import type { Resource } from '#models'
import { DatastoreRecord } from '#datastores'
import { ConstraintViolationError, InputValidationError, RecordNotFoundError } from '#errors'
import { getConfig } from '#services'

type Managed = 'id' | 'createdAt' | 'updatedAt'
export type ResourceModel = z.ZodObject<Pick<typeof Resource.shape, Managed>>
type CreateInput<M extends ResourceModel> = Omit<z.input<M>, Managed>

/** An unrepresentable ID can never match a record. Keep the datastore's binding errors out of the API. */
function recordId(id: string) {
  if (!DatastoreRecord.safeParse({ id }).success) throw new RecordNotFoundError()

  return id
}

export class FineResource<M extends ResourceModel> {
  readonly #datastore: () => Datastore
  #tenantId?: string

  /** Resolve the server's current connection only when performing an operation. */
  constructor(
    readonly name: string,
    readonly model: M,
    datastore: () => Datastore,
  ) {
    if (Object.hasOwn(model.shape, 'tenantId')) throw new TypeError('A resource cannot declare tenantId')
    this.#datastore = datastore
  }

  /** Bind a resource to a single tenant in Multi deployments. */
  forTenant(tenantId: string): FineResource<M> {
    if (getConfig().deploymentMode !== 'MULTI') throw new TypeError('Tenant scopes require MULTI')
    if (this.#tenantId !== undefined) throw new TypeError('The resource already has a tenant')

    const resource = new FineResource(this.name, this.model, this.#datastore)

    resource.#tenantId = tenantId

    return resource
  }

  /** Require an explicit owner in Multi, including for non-HTTP use. */
  #records() {
    const datastore = this.#datastore()

    if (getConfig().deploymentMode === 'SOLO') return datastore.scope({ solo: true })
    if (this.#tenantId === undefined) throw new TypeError('Use forTenant(tenantId) in MULTI')

    return datastore.scope({ tenantId: this.#tenantId })
  }

  /** Project persisted output without reapplying transforms or exposing legacy fields. */
  #fields(record: object) {
    return Object.fromEntries(
      Object.entries(record).filter(([field]) => Object.hasOwn(this.model.shape, field)),
    ) as z.output<M>
  }

  /** Return one page and a matching total from the same snapshot. */
  async list(page: ListPage) {
    const { records, total } = await this.#records().list(this.name, page)

    return { records: records.map((record) => this.#fields(record)), total }
  }

  /** Delete a record or report a missing ID. */
  async delete(id: string): Promise<void> {
    const deleted = await this.#records().delete(this.name, recordId(id))

    if (!deleted) throw new RecordNotFoundError()
  }

  /** Look up a record in this owner's collection. */
  async get(id: string): Promise<z.output<M>> {
    const stored = await this.#records().get(this.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    return this.#fields(stored)
  }

  /** Validate the complete record, including model refinements. Reject client-supplied managed fields. */
  async #parse(input: unknown, managed: object, previous?: object) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputValidationError()

    const fields = Object.keys(input)

    for (const field of fields) {
      if (Object.hasOwn(managed, field) || !Object.hasOwn(this.model.shape, field)) {
        throw new InputValidationError(422, 'validation error', { path: [field] })
      }
    }

    const parsed = await this.model.strict().safeParseAsync({ ...previous, ...input, ...managed })

    if (!parsed.success) {
      const error = new InputValidationError(422, 'validation error', { path: parsed.error.issues[0]?.path })

      error.cause = parsed.error
      throw error
    }

    const record = DatastoreRecord.safeParse({ ...this.#fields(parsed.data), ...managed })

    if (!record.success) throw new InputValidationError()

    return { record: record.data, fields }
  }

  /** Validate the merged record but only replace supplied fields, avoiding repeated transforms on the others. */
  async update(id: string, input: Partial<CreateInput<M>>): Promise<z.output<M>> {
    const records = this.#records()
    const stored = await records.get(this.name, recordId(id))

    if (!stored) throw new RecordNotFoundError()

    const managed = { id, createdAt: stored.createdAt, updatedAt: new Date().toISOString() }
    const previous = structuredClone(this.#fields(stored))
    const { record: parsed, fields } = await this.#parse(input, managed, previous)
    const updated: DatastoreRecord = { ...stored, updatedAt: managed.updatedAt }

    for (const field of fields) {
      if (parsed[field] !== undefined) updated[field] = parsed[field]
      else delete updated[field]
    }

    if (!(await records.update(this.name, updated, stored))) {
      throw new ConstraintViolationError(409, 'the record changed during the update')
    }

    return this.#fields(updated)
  }

  /** Generate the managed fields and store the model's parsed output. */
  async create(input: CreateInput<M>): Promise<z.output<M>> {
    const records = this.#records()
    const now = new Date().toISOString()
    const managed = { id: crypto.randomUUID(), createdAt: now, updatedAt: now }
    const { record } = await this.#parse(input, managed)

    await records.create(this.name, record)

    return record as z.output<M>
  }
}

/** A wrapper may override a nested mark. For a transform prefer the stored output's mark. */
function uniqueMark(schema: z.core.$ZodType): boolean | undefined {
  const mark = z.globalRegistry.get(schema)?.constraints?.unique

  if (mark !== undefined) return mark

  const { def } = (schema as z.core.$ZodTypes)._zod

  if (def.type === 'pipe') return uniqueMark(def.out) ?? uniqueMark(def.in)

  return 'innerType' in def ? uniqueMark(def.innerType) : undefined
}

/** Prepare the collection before serving requests. */
export async function initializeResource(name: string, model: ResourceModel, datastore: Datastore) {
  const fields = Object.entries(model.shape).flatMap(([field, schema]) => (uniqueMark(schema) ? [field] : []))

  await datastore.enforceUnique(name, fields)
}
