# Models and uniqueness

Define the complete record once. A collection derives writable fields, query capabilities and storage constraints from that schema.

## Base schemas and types

Import the following from `seemsfine/models`. Each schema is a Zod object with a same-named parsed record type. Use `.parse(value)` to get a record or a Zod error, `.safeParse(value)` to branch on `success`, and the async variants for asynchronous refinements.

| Schema | Schema type | Fields |
| --- | --- | --- |
| `Resource` | `ResourceModel` | `id` as UUID, `enabled` as boolean defaulting to true, `createdAt` and `updatedAt` as UTC ISO datetimes. |
| `NamedResource` | `NamedResourceModel` | All Resource fields, required `name` string of 2–64 characters and optional or null `description` string of 1–128 characters. |
| `TenantResource` | `TenantResourceModel` | All NamedResource fields and a required unique lowercase `domain` matching Zod’s domain pattern. [Management routes](?page=tenants) impose additional host restrictions. |

`ResourceModel` is also available from `seemsfine`. The schema type is `typeof Resource`. For a derived model, use `typeof Order` as its exact schema type. A bare model parse needs the managed fields. POST supplies them for you.

```ts
import { z } from 'zod'

import { NamedResource } from 'seemsfine/models'

const Order = NamedResource.extend({
  reference: z.string().regex(/\S/).meta({ constraints: { unique: true } }),
  total: z.number().positive(),
  quantity: z.int().positive().default(1),
})

type Order = z.infer<typeof Order>
type OrderModel = typeof Order

const order: Order = Order.parse({
  id: crypto.randomUUID(),
  createdAt: '2030-01-02T12:00:00Z',
  updatedAt: '2030-01-02T12:00:00Z',
  name: 'Flyers',
  reference: ' A123 ',
  total: 5,
})

console.log(order.enabled, order.quantity, JSON.stringify(order.reference))
```

Expect `true`, `1` and `" A123 "`. Run `bun examples/06-data-models.ts` for the checkout version. Parsing cannot detect another record with the same reference.

## Writes and refinements

Extend a base object and keep its original `enabled` field. The controller supplies UUID v4 IDs and timestamps. The model cannot declare `tenantId`. See [collection rules](?page=collections) for parents and references.

| Declaration | Request behavior |
| --- | --- |
| `z.number().positive()` | Rejects zero, negative numbers and numeric strings. |
| `z.string().regex(/\S/)` | Requires a non-whitespace character and keeps surrounding spaces. |
| `z.string().default('issued').meta({ readOnly: true })` | Supplies a visible value without letting the client write it. |
| `z.object({...})` inside a field | Strips unknown nested keys. Use `z.strictObject` to reject or `z.looseObject` to retain them. |

Registered writes reject unknown top-level keys. A supplied nested object replaces that field and goes through its own defaults and checks. If a [controller input schema](?page=controllers) runs first, both schemas must preserve a nested key for it to reach storage.

Use pure refinements for rules spanning fields. The model sees a complete record, including unchanged fields on PATCH. Mutating input inside a refinement can change both caller data and saved values. Keep defaults pure and safe to publish because description generation can evaluate them.

Explicit coercion, transformations, overwrite checks such as `.trim()` or `.toLowerCase()`, normalization, `.catch()` and success wrappers fail declaration checks. Inspection includes nested fields, record keys, arrays, lazy schemas and controller inputs. Use validators such as `.lowercase()` to reject instead of rewriting values. Even ordinary `z.url()` parsing can strip whitespace, tabs and newlines and merge distinct record keys. Store only [JSON-compatible data](?page=datastores).

## Unique field and compound rules

Apply field metadata to the final field schema and compound metadata to the object. This model reserves each reference per owner and reserves a press slot only for active jobs.

```ts
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Resource } from 'seemsfine/models'

const Job = Resource.extend({
  reference: z.string().meta({ constraints: { unique: { caseSensitive: false } } }),
  press: z.string(),
  startsAt: z.iso.datetime({ precision: 0 }),
  state: z.enum(['active', 'canceled']),
}).meta({
  constraints: {
    compoundUnique: [
      { name: 'pressSlot', fields: ['press', 'startsAt'], where: { state: 'active' } },
    ],
  },
})

const app = new FineServer()

app.register(new Collection({ name: 'jobs', schema: Job }))
console.log((await app.describe()).collections[0]?.uniqueConstraints)
```

Expect two rules. Opening the server installs them. Changing state to `canceled` releases the slot but keeps the reference. A unique start time alone cannot prevent overlapping intervals.

## Constraint metadata

| Export | Shape and defaults |
| --- | --- |
| `ResourceFieldConstraints` | Metadata type. `unique?` accepts true, false or `UniqueOptions`. `indexed?: boolean` is a hint. It does not install an arbitrary secondary index. |
| `ResourceSchemaConstraints` | Metadata type. `compoundUnique?` is a readonly array of `UniqueConstraint`. Each collection-level group needs at least two fields. |
| `UniqueOptions` | Strict schema and type. Optional nonblank `name`, boolean `caseSensitive` defaulting in storage to true, and `where` as a plain map of string, number, boolean or null conditions. |
| `UniqueConstraint` | Strict schema and type extending `UniqueOptions` with required `fields`, a nonempty readonly string array. Storage also checks distinct fields and distinct explicit names. |

`UniqueOptions.parse({ caseSensitive: false })` validates options. `UniqueConstraint.parse({ fields: ['reference'] })` validates a single-key storage rule. Collection resolution checks that key and condition names exist. The outermost explicit uniqueness mark wins, including `false`. For a validation pipe, output metadata takes precedence over input.

## Conflict behavior

SQLite checks uniqueness within one collection and owner. Keys compare by JSON value as stored, including type and whitespace. `caseSensitive: false` folds ASCII case for comparison while preserving the stored text. Conditions in `where` all match exactly, including type and case. An explicit null condition differs from a missing field.

A missing or null key component exempts the record. Disabled records still occupy keys unless a condition excludes them. A collision returns 409 with the rule name or field names. Adding a rule that conflicts with existing data can fail startup. Inspect existing rows before [changing a model](?page=deployment).
