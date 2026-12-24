import { z } from 'zod'

export type DatastoreScope = { solo: true; tenantId?: never } | { tenantId: string; solo?: never }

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

  return typeof id === 'string' && !!id.trim() && !id.includes('\0') && id.isWellFormed() && isJson(record, new Set())
})

export type DatastoreRecord = z.infer<typeof DatastoreRecord>

const ListFilter = z.object({
  field: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
})

export type ListFilter = z.infer<typeof ListFilter>

const ListSort = z.object({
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

export interface ScopedRecords {
  /** Store a new JSON record. Duplicate IDs within this collection and owner raise UniqueViolationError. */
  create(collection: string, record: DatastoreRecord): Promise<void>

  /** Return this owner's record or null if it does not exist. */
  get(collection: string, id: string): Promise<DatastoreRecord | null>

  /** Read one page and its total from the same snapshot. Ties retain insertion order. */
  list(collection: string, page: ListPage): Promise<{ records: DatastoreRecord[]; total: number }>

  /** Replace the document only if its stored JSON still matches expected, including key order. */
  update(collection: string, next: DatastoreRecord, expected: DatastoreRecord): Promise<boolean>

  /** Delete this owner's record and return whether it existed. */
  delete(collection: string, id: string): Promise<boolean>
}

export interface Datastore {
  /** Bind record operations to one explicit owner for the lifetime of this handle. */
  scope(owner: DatastoreScope): ScopedRecords

  /** Replace this collection's unique fields atomically. Null and absent values do not conflict. */
  enforceUnique(collection: string, fields: readonly string[]): Promise<void>

  /** Check the connection without touching application records. Reject with ConnectionError if unavailable. */
  ping(): Promise<void>

  /** Release this connection. Calling close again is harmless. */
  close(): Promise<void>
}
