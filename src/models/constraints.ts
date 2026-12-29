import { z } from 'zod'

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()])

/** Share one schema so single and compound keys accept the same uniqueness options. */
export const UniqueOptions = z.strictObject({
  /** Name the conflict for clients when the default list of field names would be unclear. */
  name: z.string().regex(/\S/).optional(),
  /** Set to false to treat ASCII case variants as duplicates. Comparisons are case-sensitive by default. */
  caseSensitive: z.boolean().optional(),
  /**
   * Apply the unique key only when every condition matches. Check the entries directly because Zod
   * records omit literal __proto__ keys. Dropping a condition would extend the rule to unintended rows.
   */
  where: z
    .custom<Readonly<Record<string, z.infer<typeof scalar>>>>(
      (value) =>
        value !== null &&
        typeof value === 'object' &&
        (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
        Object.values(value).every((item) => scalar.safeParse(item).success),
    )
    .optional(),
})

export type UniqueOptions = z.infer<typeof UniqueOptions>

/** Scope each unique key to its owner so different tenants can reuse the same combination of values. */
export const UniqueConstraint = UniqueOptions.extend({
  fields: z.array(z.string()).min(1).readonly(),
})

export type UniqueConstraint = z.infer<typeof UniqueConstraint>

/** Field metadata declares storage preferences. Parsing a record does not enforce them. */
export type ResourceFieldConstraints = {
  /** Require distinct values per owner but skip null and missing keys so optional fields can stay unset. */
  unique?: boolean | UniqueOptions
  /** The field is frequently queried and may benefit from an index. */
  indexed?: boolean
}

/** Declare multi-field rules on the object so the collection can resolve the participating fields together. */
export type ResourceSchemaConstraints = {
  /** Enforce uniqueness on each combination so individual values can still repeat. */
  compoundUnique?: readonly UniqueConstraint[]
}

// Type Zod metadata so misspelled constraint names are caught where the application declares them.
declare module 'zod' {
  interface GlobalMeta {
    constraints?: ResourceFieldConstraints & ResourceSchemaConstraints
  }
}
