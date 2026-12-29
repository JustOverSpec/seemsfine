# Controllers and direct calls

Put a business decision in one controller when both HTTP clients and application code need the same rule.

## Controller class

Import `Controller`, `ParentIds`, `QueryInput` and `QueryParams` from `seemsfine/controllers`. Only `Controller` is a runtime value here. Use the [web entry point](?page=queries) for the query schema.

`new Controller<M>(collection: Collection<M>)` binds a [collection](?page=collections) to the controller’s readonly `collection` property. Normally pass the class to the collection and use `orders.controller`. The default schema type is `ResourceModel`. Keep state specific to one request on [RequestContext](?page=middleware).

| Static declaration on a subclass | Default and effect |
| --- | --- |
| `createInput?: z.ZodObject` | All writable fields. A supplied schema restricts POST keys and can supply defaults. |
| `updateInput?: z.ZodObject` | Partial writable fields. A supplied schema can require particular keys on every PATCH. |
| `omit?: readonly string[]` | Empty list. Hides additional top-level fields from registered responses, selectors, queries and expansions. |

The collection reads declarations before constructing the controller. Inputs become strict. Declaring a managed or read-only field, an unknown name, `tenantId` or the parent key fails declaration checks even if optional. An input schema cannot bypass the complete model.

> **Omission only affects registered outputs.** A hidden value can still be writable and stored. Top-level `password` is always hidden, with no hashing. Nested values remain visible under a visible field. Direct calls can return hidden data. Select safe fields yourself.

## Methods

All instance methods below return promises. `c` is a `RequestContext`, `id` a string and `input` on writes is unknown until validated. `parents` defaults to `{}`. Results labeled record have type `z.output<M>`.

| Method | Resolves to | Behavior |
| --- | --- | --- |
| `create(c, input, parents?)` | Record | Checks ancestry, supplies UUID and timestamps, validates and inserts. |
| `get(c, id, parents?)` | Record | Reads within scope and ancestry, including disabled records. Missing or mismatched records raise `RecordNotFoundError`. |
| `list(c, input?, parents?)` | `{ records, total }` | Accepts `QueryInput` defaulting to `{}`. Applies scope, availability and parent filters before counting and paging. |
| `update(c, id, input, parents?)` | Record | Reads the previous record and validates the combined state. Updates only submitted fields and `updatedAt`. A concurrent change or deletion after the read yields 409. |
| `delete(c, id, parents?)` | `void` | Requires deletion opt-in and a matching record. Missing or disallowed deletion raises `RecordNotFoundError`. |

`ParentIds` is `Readonly<Record<string, string>>`. Supply every ancestor by field name, for example `{ shopId, orderId }`. Direct calls do not extract parents from URLs. Missing or mismatched ancestry yields 404. Forward `parents` unchanged to every base method.

For `list`, `QueryInput` has optional `filters`, `sort` and `page` with optional numeric `number` and `size`. HTTP overrides receive a resolved `QueryParams` with all three present. Direct callers can pass partial input. `super.list` validates both forms again, infers temporal formats and applies [query defaults](?page=queries). A conflicting format, invalid value, duplicate comparison or unsupported sort raises `InputValidationError`.

## Call a controller from a route

This complete Solo example uses the checkout’s Order model. Run with `FINE_SQLITE_PATH=:memory: bun summary.ts` at the repository root. The custom response contains only `total` and `names`.

```ts summary.ts
import { Collection, FineServer } from 'seemsfine'

import { Order } from './examples/06-data-models.ts'

const orders = new Collection({ name: 'orders', schema: Order })
const app = new FineServer()

app.register(orders)
app.get('/summary', async (c) => {
  const { records, total } = await orders.controller.list(c, {
    filters: [{ field: 'total', operator: 'gte', value: 5 }],
    sort: [{ field: 'total', descending: true }],
    page: { size: 10 },
  })

  return c.json({ total, names: records.map((record) => record.name) })
})
await app.open()

try {
  console.log(await (await app.request('/summary')).json())
} finally {
  await app.close()
}
```

Expect `{ total: 0, names: [] }` on empty storage. The total counts all matches. The array contains at most ten names.

## Override a method

See [Add business rules](?page=business-rules) for a full override. Check prerequisites before returning `super.create(...)` or `super.update(...)`. A rejection after the base write can leave a saved record behind. A separate check and write are not one transaction. Use [storage constraints](?page=models) for invariants that concurrent requests must preserve.

Default handling checks submitted keys, runs any custom input validator, merges managed and prior fields, validates the complete model and checks JSON compatibility before storage. An unregistered collection checks input declarations at its first direct write, but does not install storage constraints by itself.

Reads select declared model fields and supply `enabled: true` for legacy rows missing that field. PATCH preserves undeclared legacy fields in storage. Reads do not revalidate old rows. Direct calls skip target route middleware, HTTP field selection and inclusion. Use `app.request` when those behaviors matter.

## Scope and protected helpers

`Controller.resolveTenantScope(c): DatastoreScope` and its compatibility alias `Controller.scope(c)` return `{ solo: true }` or `{ tenantId }`. A missing or replaced Multi registration raises HTTP 403. Registered handlers verify scope before invoking overrides. Application code still controls what it does with the connection.

These protected methods support the base operations. Prefer forwarding to the public base methods to keep every check.

| Helper | Result and responsibility |
| --- | --- |
| `getScopedOperations(c)` | [DatastoreOperations](?page=datastores) bound to this request’s owner. |
| `resolveAndVerifyParent(operations, parents)` | Promise of the immediate `{ field, value }` link or undefined after checking every ancestor. |
| `assertRecordBelongsToParent(record, parent?)` | Returns void or throws if the record belongs elsewhere. |
| `applyParentFilter(query, parent?)` | Returns resolved query parameters with the parent constraint if present. |
| `read(c, id, parents?)` | Promise of a scoped record after parent checks. Public `get` can also reuse a matching prefetched inclusion. |
| `selectSchemaFields(record)` | Model fields only, including hidden ones, with legacy availability applied. |
