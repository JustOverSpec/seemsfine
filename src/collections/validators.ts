import { z } from 'zod'

/** Keep names and aliases literal so the router cannot interpret them as path syntax. */
export const apiIdentifierValidator = z.string().regex(/^[a-zA-Z0-9_-]+$/)

/** Allow nested routes while excluding empty segments, wildcards and route parameters. */
export const collectionPathValidator = z.string().regex(/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/)

/**
 * Zod drops object metadata when applying strict(). Keep descriptions and examples for OpenAPI,
 * leaving the registry ID on the original schema so it still identifies a single object.
 */
export function strictInput<S extends z.core.$ZodShape>(input: z.ZodObject<S>) {
  const { id: _, ...metadata } = input.meta() ?? {}

  return input.strict().meta(metadata)
}
