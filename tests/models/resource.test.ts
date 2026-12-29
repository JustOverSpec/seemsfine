import { expect, test } from 'bun:test'
import { z } from 'zod'

import type { ResourceModel } from 'seemsfine/models'
import { NamedResource, Resource } from 'seemsfine/models'

const resource = {
  id: '123e4567-e89b-12d3-a456-426614174000',
  createdAt: '2025-06-01T10:45:29.323Z',
  updatedAt: '2025-06-02T12:00:00.000Z',
}

test('resources are enabled by default and accept only boolean states', () => {
  expect(Resource.parse(resource).enabled).toBe(true)
  expect(Resource.parse({ ...resource, enabled: false }).enabled).toBe(false)
  expect(Resource.safeParse({ ...resource, enabled: 'false' }).success).toBe(false)
})

test('resources contain a UUID and ISO timestamps as strings', () => {
  const parsed: Resource = Resource.parse(resource)

  expect(parsed).toEqual({ ...resource, enabled: true })
  expect(Resource.parse({ ...resource, name: 'Acme', description: 'Widgets' })).toEqual({ ...resource, enabled: true })
  expect(Resource.safeParse({ ...resource, id: '123' }).success).toBe(false)

  for (const field of ['createdAt', 'updatedAt']) {
    expect(Resource.safeParse({ ...resource, [field]: '2025-06-01' }).success).toBe(false)
  }
})

const named: NamedResource = { ...resource, enabled: true, name: 'Acme Widgets' }

test('named resources require a name of 2 to 64 characters', () => {
  expect(NamedResource.safeParse(resource).success).toBe(false)
  expect(NamedResource.parse(named)).toEqual(named)

  for (const length of [1, 65]) {
    expect(NamedResource.safeParse({ ...resource, name: 'a'.repeat(length) }).success).toBe(false)
  }

  for (const length of [2, 3, 63, 64]) {
    expect(NamedResource.safeParse({ ...resource, name: 'a'.repeat(length) }).success).toBe(true)
  }
})

test('descriptions may be absent, null or 1 to 128 characters long', () => {
  for (const description of [null, 'a', 'ab', 'a'.repeat(127), 'a'.repeat(128)]) {
    expect(NamedResource.parse({ ...named, description })).toEqual({ ...named, description })
  }

  for (const description of ['', 'a'.repeat(129)]) {
    expect(NamedResource.safeParse({ ...named, description }).success).toBe(false)
  }
})

test('the order example preserves reference padding, defaults quantities and rejects nonpositive totals', async () => {
  const { Order } = await import('../../examples/06-data-models.ts')
  const order = { ...named, reference: '  A123 ', total: 5 }

  expect(Order.parse(order)).toEqual({ ...order, quantity: 1 })
  expect(Order.safeParse({ ...order, reference: 'A', total: 1, quantity: 1 }).success).toBe(true)

  for (const value of [-1, 0]) {
    expect(Order.safeParse({ ...order, total: value }).success).toBe(false)
    expect(Order.safeParse({ ...order, quantity: value }).success).toBe(false)
  }

  expect(Order.safeParse({ ...order, quantity: 1.5 }).success).toBe(false)
  expect(Order.safeParse({ ...order, reference: '  ' }).success).toBe(false)
})

test('applications can extend a resource without a name using a pure async refinement', async () => {
  const Event = Resource.extend({
    code: z.string(),
  }).refine(async (event) => event.code !== 'RESERVED') satisfies ResourceModel

  type Event = z.infer<typeof Event>
  const event: Event = await Event.parseAsync({ ...resource, code: 'open' })

  expect(event).toEqual({ ...resource, enabled: true, code: 'open' })
  expect((await Event.safeParseAsync({ ...event, code: 'RESERVED' })).success).toBe(false)
})
