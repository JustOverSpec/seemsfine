import { z } from 'zod'

import { UniqueConstraint } from '#models'

export type DatastoreScope =
  | { solo: true; tenantId?: never; deployment?: never }
  | { tenantId: string; solo?: never; deployment?: never }
  | { deployment: true; solo?: never; tenantId?: never }

/** Require nonblank identifiers that round-trip through text bindings without changing ownership or identity. */
export function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0') && value.isWellFormed()
}

/**
 * Zod object parsing strips literal __proto__ keys. Walk values without assigning keys so those fields
 * are validated too. Track only ancestors, since a shared child can be encoded in multiple places.
 */
function isJson(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value !== 'object') return Number.isFinite(value)
  if (ancestors.has(value)) return false

  const array = Array.isArray(value)
  const prototype = Object.getPrototypeOf(value)

  if (!array && prototype !== Object.prototype && prototype !== null) return false
  ancestors.add(value)

  for (const child of array ? value : Object.values(value)) {
    if (!isJson(child, ancestors)) return false
  }

  ancestors.delete(value)

  return true
}

export const DatastoreRecord = z.custom<{ id: string; [field: string]: z.infer<z.ZodJSONSchema> }>((record) => {
  if (!record || typeof record !== 'object' || Array.isArray(record) || Object.hasOwn(record, 'tenantId')) return false
  // A getter could return a different ID when the datastore serializes the record.
  const field = Object.getOwnPropertyDescriptor(record, 'id')
  const id: unknown = field?.enumerable && field.value

  return isIdentifier(id) && isJson(record, new Set())
})

export type DatastoreRecord = z.infer<typeof DatastoreRecord>

const temporal = {
  date: z.iso.date(),
  time: z.iso.time(),
  datetime: z.union([
    z.iso.datetime({ offset: true, local: true }),
    z.iso.datetime({ offset: true, local: true, precision: -1 }),
  ]),
}

export const ListFilter = z
  .object({
    field: z.string(),
    format: z.enum(['date', 'time', 'datetime']).optional(),
    operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']).optional(),
    value: z.union([z.string(), z.number(), z.boolean()]),
  })
  .refine(({ value, format, operator }) => {
    if (format) return temporal[format].safeParse(value).success

    return typeof value === 'number' || !operator || operator === 'eq' || operator === 'ne'
  })

export type ListFilter = z.infer<typeof ListFilter>

export const ListSort = z.object({
  field: z.string(),
  descending: z.boolean(),
})

export type ListSort = z.infer<typeof ListSort>

export const ListPage = z.object({
  offset: z.int().nonnegative(),
  limit: z.int().positive(),
  filters: z.array(ListFilter).optional(),
  sort: z.array(ListSort).optional(),
})

export type ListPage = z.infer<typeof ListPage>

export interface DatastoreOperations {
  /**
   * Store a new JSON record. Duplicate IDs within this collection and owner raise UniqueViolationError.
   * Multi tenant writes must check registration atomically with the insert to prevent orphaned records.
   */
  create(collection: string, record: DatastoreRecord): Promise<void>

  /** Return this owner's record or null if it does not exist. */
  get(collection: string, id: string): Promise<DatastoreRecord | null>

  /** Return the requested records keyed by ID, omitting missing records and those outside this owner. */
  getByIds(collection: string, ids: readonly string[]): Promise<Map<string, DatastoreRecord>>

  /** Read one page and its total from the same snapshot. Ties retain insertion order. */
  list(collection: string, page: ListPage): Promise<{ records: DatastoreRecord[]; total: number }>

  /** Replace the document only if its stored JSON still matches expected, including key order. */
  update(collection: string, next: DatastoreRecord, expected: DatastoreRecord): Promise<boolean>

  /**
   * Delete this owner's record and return whether it existed. Deleting a deployment tenant must atomically
   * reject with ConstraintViolationError while any collection contains records belonging to that tenant.
   */
  delete(collection: string, id: string): Promise<boolean>
}

/** A resolved link from a record field to an ID in another collection under the same owner. */
export const Relationship = z
  .strictObject({
    field: z.string().refine((field) => !['id', 'createdAt', 'updatedAt', 'tenantId'].includes(field)),
    target: z.string(),
    onDelete: z.enum(['restrict', 'cascade', 'setNull']),
    required: z.boolean(),
    nullable: z.boolean(),
    parent: z.boolean(),
  })
  .refine(
    (rule) => (!rule.parent || (rule.required && !rule.nullable)) && (rule.onDelete !== 'setNull' || rule.nullable),
  )

export type Relationship = z.infer<typeof Relationship>

/** Validate direct datastore calls before changing any indexes. */
export function validateUnique(constraints: readonly (string | UniqueConstraint)[]) {
  if (!Array.isArray(constraints)) throw new TypeError('Expected an array of unique constraints')
  const names = new Set<string>()

  for (const rule of constraints) {
    if (typeof rule === 'string') continue
    if (!UniqueConstraint.safeParse(rule).success) throw new TypeError('Invalid unique constraint')
    if (new Set(rule.fields).size !== rule.fields.length) throw new TypeError('Unique fields must be distinct')
    if (rule.name !== undefined) {
      if (names.has(rule.name)) throw new TypeError('Expected a distinct constraint name')
      names.add(rule.name)
    }
  }
}

export interface Datastore {
  /** Replace the listed collections' outgoing relationships together, validating existing records first. */
  enforceRelationships?(collections: ReadonlyMap<string, readonly Relationship[]>): Promise<void>

  /** Bind record operations to one explicit owner for the lifetime of this handle. */
  getScopedOperations(owner: DatastoreScope): DatastoreOperations

  /** Replace this collection's unique constraints atomically. Null and absent values do not conflict. */
  enforceUnique(collection: string, constraints: readonly (string | UniqueConstraint)[]): Promise<void>

  /** Check the connection without touching application records. Reject with ConnectionError if unavailable. */
  ping(): Promise<void>

  /** Release this connection. Calling close again is harmless. */
  close(): Promise<void>
}

/** Open the configured datastore. The caller must close it. */
export async function openDatastore(): Promise<Datastore> {
  // The adapter uses the schemas above, so load it after this module initializes.
  const { createSqliteDatastore } = await import('./sqlite/sqlite.ts')

  return createSqliteDatastore()
}
