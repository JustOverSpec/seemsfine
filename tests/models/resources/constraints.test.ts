import { expect, test } from 'bun:test'
import { z } from 'zod'

import type { RecordFieldConstraints, RecordSchemaConstraints } from 'seemsfine/datastores'
import type { ResourceFieldConstraints, ResourceSchemaConstraints } from 'seemsfine/models'
import { Resource } from 'seemsfine/models'

test('field and compound constraints accompany existing schema metadata', () => {
  const reference: ResourceFieldConstraints = { unique: true } satisfies RecordFieldConstraints
  const constraints: ResourceSchemaConstraints = {
    compoundUnique: [{ fields: ['region', 'number'] }],
  } satisfies RecordSchemaConstraints
  const Order = Resource.extend({
    reference: z.string().meta({ example: 'A123', constraints: reference }),
    region: z.string().meta({ constraints: { indexed: true } }),
    number: z.number(),
  }).meta({ constraints })

  expect(Order.shape.reference.meta()).toEqual({ example: 'A123', constraints: { unique: true } })
  expect(Order.shape.region.meta()?.constraints).toEqual({ indexed: true })
  expect(Order.meta()?.constraints).toEqual({ compoundUnique: [{ fields: ['region', 'number'] }] })
})

test('a misspelled constraint does not compile', () => {
  // @ts-expect-error The constraint is named unique.
  z.string().meta({ constraints: { uniqe: true } })
})
