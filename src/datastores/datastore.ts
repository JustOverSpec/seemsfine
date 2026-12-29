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
  // Require an enumerable data property because a getter could change the ID during serialization.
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

const equality = ['eq', 'ne'] as const
const comparisons = [...equality, 'gt', 'gte', 'lt', 'lte'] as const

/** Share the stored-type rules with OpenAPI so documented filters also pass datastore validation. */
export function filterOperators(type: string): readonly (typeof comparisons)[number][] {
  return type === 'number' || Object.hasOwn(temporal, type) ? comparisons : equality
}

export const ListFilter = z
  .object({
    field: z.string(),
    format: z.enum(['date', 'time', 'datetime']).optional(),
    operator: z.enum(comparisons).optional(),
    value: z.union([z.string(), z.number(), z.boolean()]),
  })
  .refine(({ value, format, operator }) => {
    if (format && !temporal[format].safeParse(value).success) return false

    return !operator || filterOperators(format ?? typeof value).includes(operator)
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

  /** Return null for missing and out-of-scope IDs alike so callers cannot detect another owner’s records. */
  get(collection: string, id: string): Promise<DatastoreRecord | null>

  /** Index this owner’s matches by ID so callers can resolve many links in one read. Omit missing IDs. */
  getByIds(collection: string, ids: readonly string[]): Promise<Map<string, DatastoreRecord>>

  /** Use one snapshot so writes cannot skew the page total. Break ties by insertion order. */
  list(collection: string, page: ListPage): Promise<{ records: DatastoreRecord[]; total: number }>

  /** Return false on a JSON mismatch, including key order, so a stale update cannot overwrite a newer version. */
  update(collection: string, next: DatastoreRecord, expected: DatastoreRecord): Promise<boolean>

  /**
   * Delete this owner’s record and report whether it existed. To prevent orphaned data, atomically reject
   * tenant deletion with ConstraintViolationError if any collection still holds records for that tenant.
   */
  delete(collection: string, id: string): Promise<boolean>
}

/**
 * Describe links within one owner. A parent determines a record's route, so its ID must always
 * be present and non-null. Other links can be optional, nullable or both. A setNull action needs
 * explicit permission to store null because clearing a link keeps the field on the record.
 */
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

/** Validate direct calls before changing indexes so malformed rules cannot displace working constraints. */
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
  /** Validate existing records and replace outgoing rules together so a failure preserves the previous graph. */
  enforceRelationships?(collections: ReadonlyMap<string, readonly Relationship[]>): Promise<void>

  /** Bind the handle to one owner for its lifetime so later calls cannot silently switch scope. */
  getScopedOperations(owner: DatastoreScope): DatastoreOperations

  /** Replace rules atomically to preserve them on failure. Null and absent values do not conflict. */
  enforceUnique(collection: string, constraints: readonly (string | UniqueConstraint)[]): Promise<void>

  /** Probe without application data so health checks need no owner. Reject with ConnectionError on failure. */
  ping(): Promise<void>

  /** Release the connection idempotently so cleanup can safely run again after a partial shutdown. */
  close(): Promise<void>
}

/** Open a caller-owned connection so standalone scripts can use storage without starting the server. */
export async function openDatastore(): Promise<Datastore> {
  // The adapter uses the schemas above, so load it after this module initializes.
  const { createSqliteDatastore } = await import('./sqlite/sqlite.ts')

  return createSqliteDatastore()
}
