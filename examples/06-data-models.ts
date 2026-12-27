import { z } from 'zod'

import { NamedResource } from 'seemsfine/models'

export const Order = NamedResource.extend({
  reference: z
    .string()
    .trim()
    .min(1)
    .meta({ constraints: { unique: true } }),
  total: z.number().positive(),
  quantity: z.int().positive().default(1),
})

export type Order = z.infer<typeof Order>

// Run bun examples/06-data-models.ts to see the trimmed reference and default quantity.
// Only the datastore can enforce uniqueness because parsing one order cannot detect other orders.
if (import.meta.main) {
  const order: Order = Order.parse({
    id: '123e4567-e89b-12d3-a456-426614174000',
    name: 'First order',
    createdAt: '2025-06-01T10:45:29.323Z',
    updatedAt: '2025-06-01T10:45:29.323Z',
    reference: '  A123 ',
    total: 5,
  })

  console.log(order)
}
