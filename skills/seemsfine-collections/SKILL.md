---
name: seemsfine-collections
description: Build SeemsFine CRUD routes from Zod models, register collections, select MCP operations, scope children and references, enforce conditional uniqueness, or customize controllers and field visibility.
---

# Register a resource

Extend `Resource` to keep server IDs, timestamps and the inherited `enabled` default. Use declared JSON types and pure refinements. Coercion, normalization such as `.trim()` and transforms in models or controller inputs fail declaration checks. Send writable fields directly in the JSON body. PATCH preserves omitted top-level fields.

## Nest records and constrain writes

Here a shelf owns copies. A copy links to a book without nesting the book in its URL.

```ts
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { NamedResource, Resource } from 'seemsfine/models'

const app = new FineServer()
const shelves = new Collection({ name: 'shelves', schema: NamedResource })
const books = new Collection({ name: 'books', schema: NamedResource })
const Copy = Resource.extend({
  shelfId: z.uuid(),
  bookId: z.uuid(),
  barcode: z.string().min(1).meta({ constraints: { unique: true } }),
  slot: z.number().int(),
}).meta({
  description: 'Physical copies of books and their slots on a shelf.',
  constraints: {
    compoundUnique: [{ fields: ['shelfId', 'slot'], where: { enabled: true } }],
  },
})

class CopyController extends Controller<typeof Copy> {
  static readonly omit = ['barcode']
}

const copies = new Collection({
  name: 'copies',
  schema: Copy,
  parent: shelves,
  parentIdField: 'shelfId',
  references: { bookId: books },
  controller: CopyController,
})

app.register(shelves)
app.register(books)
app.register(copies)
```

Register the exact target instances before `await app.open()`. Create a shelf and book with `{"name":"Sample"}` at their respective POST routes. POST `bookId`, `barcode` and numeric `slot` to `/shelves/{shelfId}/copies`. The URL supplies the parent. New links require enabled targets in the same owner scope. Read with `?include=book&fields[book]=name` to check the reference.

SQLite checks uniqueness per owner. Include the parent key for a per-parent rule. A duplicate active slot returns 409 even with another barcode. PATCH the first copy with `{"enabled":false}` and retry. The slot is free but the barcode stays reserved.

To release a unique value while keeping history in default lists, keep the record enabled and use a domain status in the constraint, such as `where: { status: 'active' }`. Setting `enabled: false` hides the record from default lists and frees a key only when its constraint explicitly excludes disabled records.

All `where` conditions match exactly. Missing or null keys are exempt. For ASCII case-insensitive comparison use `unique: { caseSensitive: false }` to preserve stored spelling.

## Choose MCP tools

MCP uses the model's `description` for each tool. By default, a collection offers `list`, `get`, `create` and `update`, plus `delete` only with `deletable: true`.

To offer only `copies_list` and `copies_get` for copies, replace `app.register(copies)` with `app.register(copies, { mcpOperations: ['list', 'get'] })`. To omit all copy tools, use `app.register(copies, { mcp: false })`. HTTP writes remain available. Tool results respect `omit`, so the barcode stays hidden. Enforce caller access separately.

## Keep writes and visibility separate

- Narrow writable fields with static `createInput` or `updateInput` schemas such as `Copy.pick({ slot: true })` for updates. Check business rules before `super.update(c, id, input, parents)`. Forward all ancestor IDs on direct calls and overrides. Keep request state on `c` because the controller is shared.
- Registered responses omit top-level `password` and fields in `omit`. Check that POST returns 201 without the barcode and GET with `?fields=barcode` returns 422. Nested values remain intact. Direct controller calls return full records, so select safe fields in custom handlers.
- Disabled records remain readable by ID. DELETE requires `deletable: true`. Linked targets default to restricted deletion (409).

Close the app after local requests with `await app.close()`.
