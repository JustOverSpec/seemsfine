import { expect, test } from 'bun:test'
import { z } from 'zod'

import { Resource } from 'seemsfine/models'

const resource = {
  id: '123e4567-e89b-12d3-a456-426614174000',
  name: 'Acme Widgets',
  createdAt: '2025-06-01T10:45:29.323Z',
  updatedAt: '2025-06-02T12:00:00.000Z',
}

test('resources retain a UUID and ISO timestamps as strings', () => {
  const parsed: Resource = Resource.parse(resource)

  expect(parsed).toEqual(resource)
  expect(Resource.safeParse({ ...resource, id: '123' }).success).toBe(false)

  for (const field of ['createdAt', 'updatedAt']) {
    expect(Resource.safeParse({ ...resource, [field]: '2025-06-01' }).success).toBe(false)
  }
})

test('resource names require 2 to 64 characters', () => {
  for (const length of [1, 65]) {
    expect(Resource.safeParse({ ...resource, name: 'a'.repeat(length) }).success).toBe(false)
  }

  for (const length of [2, 3, 63, 64]) {
    expect(Resource.safeParse({ ...resource, name: 'a'.repeat(length) }).success).toBe(true)
  }
})

test('descriptions may be absent, null or 1 to 128 characters long', () => {
  for (const description of [null, 'a', 'ab', 'a'.repeat(127), 'a'.repeat(128)]) {
    expect(Resource.parse({ ...resource, description })).toEqual({ ...resource, description })
  }

  for (const description of ['', 'a'.repeat(129)]) {
    expect(Resource.safeParse({ ...resource, description }).success).toBe(false)
  }
})

test('the order example normalizes references, defaults quantities and rejects nonpositive totals', async () => {
  const { Order } = await import('../../../examples/06-data-models.ts')
  const order = { ...resource, reference: '  A123 ', total: 5 }

  expect(Order.parse(order)).toEqual({ ...resource, reference: 'A123', total: 5, quantity: 1 })
  expect(Order.safeParse({ ...order, reference: 'A', total: 1, quantity: 1 }).success).toBe(true)

  for (const value of [-1, 0]) {
    expect(Order.safeParse({ ...order, total: value }).success).toBe(false)
    expect(Order.safeParse({ ...order, quantity: value }).success).toBe(false)
  }

  expect(Order.safeParse({ ...order, quantity: 1.5 }).success).toBe(false)
  expect(Order.safeParse({ ...order, reference: '  ' }).success).toBe(false)
})

test('applications can pick managed fields and extend them with async transforms and refinements', async () => {
  const Event = Resource.pick({ id: true, createdAt: true, updatedAt: true })
    .extend({
      code: z.string().transform(async (code) => code.toUpperCase()),
    })
    .refine((event) => event.code !== 'RESERVED')

  type Event = z.infer<typeof Event>
  const { id, createdAt, updatedAt } = resource
  const event: Event = await Event.parseAsync({ id, createdAt, updatedAt, code: 'open' })

  expect(event).toEqual({ id, createdAt, updatedAt, code: 'OPEN' })
  expect((await Event.safeParseAsync({ ...event, code: 'reserved' })).success).toBe(false)
})
