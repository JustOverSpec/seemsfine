import { z } from 'zod'

// biome-ignore format: Keep each validation step and its metadata on separate lines.
export const Resource = z.object({
  id: z.uuid()
    .describe('The unique identifier for the resource')
    .meta({
      readOnly: true,
      example: '123e4567-e89b-12d3-a456-426614174000',
    }),
  enabled: z.boolean()
    .default(true)
    .describe('Whether the record is available in default lists and for new relationships'),
  createdAt: z.iso.datetime()
    .describe('The date and time the object was created')
    .meta({
      readOnly: true,
      format: 'date-time',
      example: '2025-06-01T10:45:29.323Z',
    }),
  updatedAt: z.iso.datetime()
    .describe('The date and time the object was last updated')
    .meta({
      readOnly: true,
      format: 'date-time',
      example: '2025-06-01T10:45:29.323Z',
    }),
})

export type Resource = z.infer<typeof Resource> // Type of a validated resource record.
export type ResourceModel = typeof Resource // Type of the Zod schema used to define a collection.

// biome-ignore format: Keep each validation step and its metadata on separate lines.
export const NamedResource = Resource.extend({
  name: z.string()
    .min(2)
    .max(64)
    .describe('The name of the object')
    .meta({
      example: 'Acme Widgets',
    }),
  description: z.string()
    .min(1)
    .max(128)
    .nullish()
    .describe('The description of the object')
    .meta({
      example: 'A widget company',
    }),
})

export type NamedResource = z.infer<typeof NamedResource> // Type of a validated named resource record.
export type NamedResourceModel = typeof NamedResource // Type of the Zod schema used to define a collection.

/** Check both definitions because replacing a field such as id can drop the base resource's read-only annotation. */
export function isReadOnly(shape: z.ZodRawShape, name: string) {
  const base: z.ZodRawShape = Resource.shape

  return [base[name], shape[name]].some(
    (field) => field instanceof z.core.$ZodType && z.globalRegistry.get(field)?.readOnly === true,
  )
}
