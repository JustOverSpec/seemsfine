# Collections and relationships

A collection connects a model to a path, a shared controller and the rules the datastore must enforce.

## CollectionOptions

Import `Collection` and the type `CollectionOptions` from `seemsfine`. `new Collection<M extends ResourceModel>(options: CollectionOptions<M>)` returns a collection typed by its schema. Let TypeScript infer `M` or supply `typeof Order`. The default type parameter is `ResourceModel`.

| Option | Required or default | Contract |
| --- | --- | --- |
| `name` | Required string | Unique collection and storage name, using one or more ASCII letters, digits, underscores or hyphens. `tenants` is reserved. |
| `schema` | Required `M` | [Resource model](?page=models) inheriting `enabled` unchanged and omitting `tenantId`. |
| `path` | `/` plus name | One or more literal segments, each starting with a slash and using the name character set. No trailing slash, parameters or wildcards. |
| `controller` | `Controller` | [Controller class](?page=controllers) constructed once with this collection. |
| `deletable` | `false` | Only true enables both DELETE and direct controller deletion. |
| `parent` | Absent | Collection or object with `collection`, optional `as` and optional `onDelete`. Adds a parent ID to the path. |
| `parentIdField` | Derived from parent | Override the ID field and path parameter together. Requires a parent. |
| `references` | Empty object | Plain map from application UUID field names to collection instances or link options. |

Renaming `path` changes URLs. Renaming `name` selects a different set of stored records. Register each instance with [FineServer](?page=server) before opening. Construction and registration throw for invalid declarations and path conflicts. Graph checks run later so targets can register in any order.

## Declare links

A parent owns a position in the URL. A reference stores a link without nesting the route. This script prints `/shops/:shopId/jobs` and the two resolved rules without opening storage.

```ts
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'

const shops = new Collection({ name: 'shops', schema: NamedResource })
const presses = new Collection({ name: 'presses', schema: NamedResource, deletable: true })
const jobs = new Collection({
  name: 'jobs',
  schema: NamedResource.extend({
    pressId: z.uuid().nullable(),
  }),
  parent: shops,
  references: {
    pressId: { collection: presses, as: 'printer', onDelete: 'setNull' },
  },
})
const app = new FineServer()

app.register(jobs)
app.register(shops)
app.register(presses)
console.log(jobs.path, (await app.describe()).collections[0]?.relationships)
```

POST to `/shops/{shopId}/jobs` with `name` and `pressId`, using null if no press is assigned. A GET can [include](?page=queries) `shop` and `printer`. Follow the [relationships guide](?page=relationships) to make linked requests.

## Parent and reference checks

For a parent name longer than one character, remove one trailing lowercase `s` and append `Id`. Otherwise append `Id` directly. Override irregular names explicitly. A nested path prefixes the child’s own path with its parent path and `/:parentIdField`. Ancestor parameter names must be distinct.

If absent from the model, the immediate parent ID is added to the collection schema without changing the original model. Declare it yourself for precise TypeScript access. It must be required and non-null. Its value comes from the route and cannot change through a write. A parent field cannot double as a reference.

Both kinds of links require writable model fields accepting UUID v4, such as `z.uuid()` or `z.uuidv4()`. References may be optional, nullable or both. Use the exact registered target instance. Missing targets, self-links, cycles and callbacks fail validation.

The default inclusion alias removes a final `Id`. Supply `as` when that would collide. Aliases must use the name character set and avoid Object prototype keys, other aliases and every model field, even a hidden one. Hidden links still enforce integrity but cannot expand.

New or changed links must resolve to enabled records under the same owner, or the write returns 404. Disabling a target preserves existing links, unrelated edits and inclusion.

## Delete policies

> **Choose cascades before enabling deletion.** SQLite performs these actions without calling dependent controllers. A dependent controller’s business rule will not stop a cascade.

| `onDelete` | Where allowed | Result when the target is deleted |
| --- | --- | --- |
| `restrict` | Both, default | A matching dependent blocks deletion with 409. |
| `cascade` | Both, with `deletable: true` on the dependent | Deletes dependent records recursively. |
| `setNull` | References whose declared field accepts null, including refinements | Clears matching links and updates `updatedAt`. Whole-record refinements do not run. |

SQLite checks restrictions across the cascade before deleting anything. A restriction wins even if another path would delete that dependent. Use `setNull` only when the surviving record remains valid.

## Inspect a collection

The instance exposes resolved `name`, `schema`, `path`, `deletable`, `parent`, `parentIdField`, `references` and `controller`. Treat these and the following inspection results as read-only.

| Member | Result |
| --- | --- |
| `createInputValidator`, `updateInputValidator` | Strict Zod objects for the input shapes. Full model checks and persistence still belong to the controller. |
| `visibleFields` | Read-only set of top-level output names, excluding `password` and controller omissions. |
| `comparableFields` | Lazily cached read-only map of [queryable fields](?page=queries) to their comparison types. |
| `inclusions` | Map of visible aliases to `{ field, target }` resolved at startup. Offline description uses separate maps. |
| `hasInputOverride('create' or 'update')` | Boolean indicating a supplied input schema for that operation. |
| `ensureInputSchemasReady(): void` | Checks declarations once on success. Throws `TypeError` for prohibited input declarations. |
| `relationships(collections, inclusions?): Promise<Relationship[]>` | Checks this collection against a read-only map of names to instances. Clears and repopulates the supplied alias map, defaulting to the live `inclusions` map. |

Use `await app.describe()` for inspection. Calling `relationships` directly mutates the alias map and does not check the entire graph for cycles.
