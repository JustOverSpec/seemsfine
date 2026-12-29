# Datastores and SQLite

Open a database, bind operations to one owner and understand what an alternative datastore must guarantee.

## Open a connection

Import all APIs on this page from `seemsfine/datastores`. Use one of the following entry points.

| Signature | Result |
| --- | --- |
| `openDatastore(): Promise<Datastore>` | Initializes shared settings and opens configured SQLite. Failures reject the promise. |
| `createSqliteDatastore(path?: string): SqliteDatastore` | Opens SQLite synchronously. Failures throw. |
| `new SqliteDatastore(path?: string)` | Equivalent to the synchronous factory. Implements `Datastore`. |

Passing no path uses [FINE_SQLITE_PATH](?page=configuration). An explicit file path or `:memory:` bypasses configuration at construction. Binding a tenant scope still initializes settings. All three entry points create caller-owned connections. None publishes the shared connection. Close them even if you pass one to FineServer.

> **Raw operations bypass controller policy.** The caller chooses the owner, sees stored fields and can delete records without a collection’s opt-in. Never derive scope from untrusted input. Prefer [controller methods](?page=controllers) for application requests.

This example uses a fresh in-memory database. It writes a record, checks that a second write still sees the original version and prints the updated total.

```ts
import { createSqliteDatastore } from 'seemsfine/datastores'

const db = createSqliteDatastore(':memory:')

try {
  await db.ping()
  await db.enforceUnique('jobs', ['reference'])
  const jobs = db.getScopedOperations({ solo: true })

  await jobs.create('jobs', { id: 'one', reference: 'A123', total: 5 })
  const original = await jobs.get('jobs', 'one')

  if (!original) throw new Error('Missing job')
  const saved = await jobs.update('jobs', { ...original, total: 10 }, original)

  if (!saved) throw new Error('Job changed')
  console.log((await jobs.get('jobs', 'one'))?.total)
} finally {
  await db.close()
}
```

Expect `10`. Direct writes supply their own IDs and timestamps if needed. The datastore does not run your Zod model.

## Datastore interface

| Member | Contract |
| --- | --- |
| `ping(): Promise<void>` | Check connectivity without an owner or application data. Reject with `ConnectionError` on failure. |
| `getScopedOperations(owner: DatastoreScope): DatastoreOperations` | Bind the owner once for the handle’s lifetime. Invalid scopes throw `TypeError`. |
| `enforceUnique(collection, constraints): Promise<void>` | Replace this collection’s full set of unique rules atomically. Pass a readonly array of field names or [UniqueConstraint](?page=models) objects. An empty array removes existing rules. |
| `enforceRelationships?(collections): Promise<void>` | Replace outgoing rules for the supplied sources together. Input is a readonly map from collection names to readonly `Relationship` arrays. Validate existing rows and preserve previous rules on failure. Required at startup when links exist. |
| `close(): Promise<void>` | Release storage idempotently. SQLite rejects subsequent operations, including through prior handles, with `ConnectionError`. |

`DatastoreScope` allows exactly one of `{ solo: true }`, `{ deployment: true }` or `{ tenantId: string }`. Storage separates these owners even when IDs and collection names match. A SQLite identifier must be a nonblank, well-formed string without NUL. This applies to tenant IDs, collection names and record IDs. Applications normally use [resolved tenant UUIDs](?page=isolation).

## DatastoreOperations interface

All methods start with a string collection name. IDs are strings. Return values below are the resolved promise values. Every operation stays within the handle’s owner.

| Method | Result | Required behavior |
| --- | --- | --- |
| `create(collection, record)` | `void` | Insert a new record. Duplicate IDs or keys raise `UniqueViolationError`. In Multi, atomically require an existing registration when inserting tenant data. |
| `get(collection, id)` | Record or null | Missing and out-of-scope IDs look identical. |
| `getByIds(collection, ids)` | `Map<string, DatastoreRecord>` | Accept a readonly ID array. Return one entry per found ID, skipping missing rows. Used for inclusion. |
| `list(collection, page)` | `{ records: DatastoreRecord[], total: number }` | Apply all filters before counting and paging. Use one snapshot and break ties by insertion order. No implicit enabled filter here. |
| `update(collection, next, expected)` | Boolean | Replace the full record only if its stored JSON equals `expected`, including key order. A stale or missing row returns false. |
| `delete(collection, id)` | Boolean | Return false when absent. Apply installed relationship rules. Reject tenant deletion atomically with 409 if any owner records remain, including retired collections. |

Pass the original full result of `get` as `expected`. Reordering properties or dropping legacy fields can make the comparison fail. A controller turns a failed conditional update into 409.

## Storage schemas

Each name below exports both a Zod schema and its inferred type. Use `.safeParse(value)` to check a proposed value. The operation can still fail for a conflict, connection issue or invalid owner.

| Schema | Shape |
| --- | --- |
| `DatastoreRecord` | Plain JSON object with an own, enumerable string `id` data property. No top-level `tenantId`, cycles, nonfinite numbers or non-JSON values. SQLite rejects inconsistent serialized identity and excessive nesting. |
| `ListPage` | Required nonnegative integer `offset` and positive integer `limit`, optional `filters: ListFilter[]` and `sort: ListSort[]`. The HTTP cap of 100 applies above this layer. |
| `ListSort` | `field: string` and required `descending: boolean`. |
| `ListFilter` | `field: string`, string, finite number or boolean `value`, optional `operator` defaulting to equality and optional `format` of `date`, `time` or `datetime`. Supply format for temporal comparison. |
| `Relationship` | Strict object with string `field` and `target` collection name, `onDelete` and required booleans `required`, `nullable` and `parent`. |

`ListPage.parse({ offset: 0, limit: 20, filters: [{ field: 'enabled', value: true }] })` selects the first twenty enabled rows. See [operator semantics](?page=queries). Legacy rows missing `enabled` count as true when filtering and sorting. A raw read returns the stored document.

A relationship field cannot be `id`, `createdAt`, `updatedAt` or `tenantId`. SQLite requires distinct fields and at most one parent per source. A parent is required and non-nullable. `onDelete` accepts `restrict`, `cascade` or, for nullable links only, `setNull`. The collection layer adds [graph checks](?page=collections).

## SQLite behavior and limits

SQLite creates missing parent directories and prepares record tables on first record use or constraint installation. It prefers WAL, accepts a readable database when switching modes is blocked and enables recursive triggers. Busy waits can block Bun’s event loop for up to five seconds per statement.

A live database can have uncheckpointed writes in its WAL. [Back up and reopen storage safely](?page=persistence). An in-memory database belongs to one connection.

Connection failures raise `ConnectionError`. Invalid records and pages raise `InputValidationError`. A missing required link raises `RecordNotFoundError`. A restricted deletion or parent change raises `ConstraintViolationError`. Other SQLite operation failures can surface as `QueryError` with the original cause. See [HTTP translation](?page=errors).

A custom datastore passed to FineServer must enforce the same isolation, conditional writes, atomic constraint changes and tenant deletion checks. Do not assume multiple controller calls share one transaction. There is no collection-level transaction option.
