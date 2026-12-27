import { z } from 'zod'

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()])

/** Settings shared by individual and compound uniqueness. */
export const UniqueOptions = z.strictObject({
  /** Public conflict detail. Defaults to the field names. */
  name: z.string().regex(/\S/).optional(),
  /** Set to false to fold ASCII case in string keys. Defaults to true. */
  caseSensitive: z.boolean().optional(),
  /** Match every condition exactly. Check entries directly because Zod records omit literal __proto__ keys. */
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

/** Fields that must be unique together within an owner. */
export const UniqueConstraint = UniqueOptions.extend({
  fields: z.array(z.string()).min(1).readonly(),
})

export type UniqueConstraint = z.infer<typeof UniqueConstraint>

/** Field metadata declares storage preferences. Parsing a record does not enforce them. */
export type ResourceFieldConstraints = {
  /** Values should be unique within a tenant, ignoring null and missing values. */
  unique?: boolean | UniqueOptions
  /** The field is frequently queried and may benefit from an index. */
  indexed?: boolean
}

/** Object metadata describes constraints that span multiple fields. */
export type ResourceSchemaConstraints = {
  /** Each ordered group of fields should be unique together. */
  compoundUnique?: readonly UniqueConstraint[]
}

// Check constraint names at the Zod .meta() call where applications declare them.
declare module 'zod' {
  interface GlobalMeta {
    constraints?: ResourceFieldConstraints & ResourceSchemaConstraints
  }
}
