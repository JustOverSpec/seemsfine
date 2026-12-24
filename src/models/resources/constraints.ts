/** Field metadata declares storage preferences. Parsing a record does not enforce them. */
export type ResourceFieldConstraints = {
  /** Values should be unique within a tenant, ignoring null and missing values. */
  unique?: boolean
  /** The field is frequently queried and may benefit from an index. */
  indexed?: boolean
}

/** Object metadata describes constraints that span multiple fields. */
export type ResourceSchemaConstraints = {
  /** Each ordered group of fields should be unique together. */
  compoundUnique?: Array<{ fields: readonly string[] }>
}

// Check constraint names at the Zod .meta() call where applications declare them.
declare module 'zod' {
  interface GlobalMeta {
    constraints?: ResourceFieldConstraints & ResourceSchemaConstraints
  }
}
