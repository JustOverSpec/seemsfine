# SeemsFine coding standards

Use this reference to decide where code belongs, when it runs and which guarantees it must preserve. See [Contributing to SeemsFine](CONTRIBUTING.md) for the change, testing and review process.

## Simplicity and responsibility

- Prefer the native behavior and defaults of Bun, Hono, Zod and SQLite when they meet the requirement. Reuse the nearest suitable implementation before adding a wrapper or dependency.
- Give each guarantee one owner. Declare a rule once and enforce it where the necessary information is available. A model declares uniqueness, a collection resolves the fields and the datastore checks other records.
- Distinguish application decisions from framework guarantees. Developers own business rules, pure refinements and access control. SeemsFine owns request handling, validation, data isolation and persistence rules.
- Add defensive code for a concrete failure. Identify how it can happen and what the check prevents. Apply shared checks wherever a caller can supply or change the input. Preserve the order and specificity of errors.
- Keep the order of work clear at the call site. Extract a helper when it gives a distinct responsibility a clear name. File length alone is a poor reason to add an abstraction.
- Preserve existing APIs and file locations unless the agreed change replaces or moves them. Add compatibility code only when explicitly required. Remove superseded code and tests while keeping coverage for guarantees that still apply.

## Code ownership

Assume code runs at request time unless its name or location makes another lifetime clear. Put startup preparation in `src/server/startup/` so readers can distinguish declaration checks from validation of each request.

| Under `src/` | Responsibility |
| --- | --- |
| `models/` | Persistable resources and their field and compound constraints. Keep these independent of controllers, HTTP, server state and datastore implementations. |
| `collections/` | Derive input schemas, visible fields, query capabilities, uniqueness rules and descriptions from models and datastore contracts. |
| `controllers/` | Use collection types, list query rules, datastore contracts and the request context to perform scoped operations on records. |
| `server/` | Wire routes, manage shared services and own the server lifecycle. |
| `server/startup/` | Check registrations and schema declarations, resolve relationships and install datastore constraints. |
| `server/openapi/` | Generate the API document from application metadata and HTTP response schemas. |
| `web/` | Run middleware, parse HTTP requests, define response schemas, build envelopes and pagination links, and translate errors. |
| `datastores/` | Define filter, sort and page contracts. Isolate owners and enforce constraints. Keep Hono contexts and HTTP details out of storage. |
| `logging/` | Provide `FineLogger` and its backends. HTTP request logging belongs in `web/middleware/`. |
| `config/`, `errors/` | Define and validate settings in `config/`. Define shared error classes in `errors/`. |

### Classes and comments

Give each class one responsibility. Use classes for framework objects and operations that share state. Keep state and its lifetime together, using private instance fields such as `SqliteOperations.#connection` or a private static field such as `FineServer.#active` for shared state. Use standalone functions for stateless helpers.

Use inheritance for genuine specializations. `BaseController` handles CRUD, record validation and persistence. `ResourceController`, exported as `Controller`, adds tenant and parent scope. Keep the order of operations visible in the calling method.

Every JSDoc and inline comment must explain what the code does and why it matters. One sentence can explain a simple guard. For complex code, explain how the parts work together, why the order matters and what could fail. Use a concrete example when it clarifies an edge case.

## Naming and TypeScript

- Write **SeemsFine** for the product and `seemsfine` for package imports. Prefix environment variables with `FINE_` and separate uppercase words with underscores, as in `FINE_DEPLOYMENT_MODE`.
- Reserve the `Fine` prefix for primary entry points and foundational classes such as `FineServer`, `FineConfig` and `FineError`. Give supporting classes, types and models descriptive PascalCase names such as `Collection` and `TenantResource`, even when public.
- Name implementations by capability. Qualify alternatives where needed, as in `SqliteOperations` for `DatastoreOperations`. Let directories supply context. Both startup and SQLite have a `relationships.ts`, while `server/inclusion.ts` expands related records.
- Use camelCase for variables, properties and functions. Start operations with a verb. Use specific verbs such as `resolveTenantScope()`, `getScopedOperations()`, `selectSchemaFields()` and `validateAndPrepareRecord()`. Use `create()` and `update()` when the receiver already identifies the resource.
- Use strict TypeScript, two spaces, single quotes and a 120-column target. Omit optional semicolons. Use interfaces for capabilities such as `LoggerBackend` and type aliases for plain data.
- Group imports by runtime and Hono, other packages, then local modules. Separate type imports and put them first within each group. Use relative paths nearby and the `#` imports in [package.json](package.json) for shared framework modules and tests. Use public package names in [numbered examples](examples/01-hello-world.ts) and package export tests.
- Declare package entry points in `package.json`. Export public APIs through each directory’s `index.ts`, except for [`seemsfine/services`](src/services.ts), which exposes live bindings and standalone initializers. Keep the datastore setter private to the server.

## Models and records

A **resource** is a Zod schema for one kind of data. A **record** is one persisted instance. Define the base schema in [resource.ts](src/models/resource.ts) and constraint metadata in [constraints.ts](src/models/constraints.ts). Split long Zod chains across lines. Attach descriptions, examples and constraints to the fields they describe.

Declare and export types beside their schema. Give the inferred record the schema’s name. When callers also need a reusable schema type, name it `<Name>Model`. Keep the pair adjacent with short inline comments, as in the [Order example](examples/06-data-models.ts).

```ts
export type Resource = z.infer<typeof Resource> // Type of a validated resource record.
export type ResourceModel = typeof Resource // Type of the Zod schema used to define a collection.
```

### Input validation

- Reject coercion, normalization and transforms in model and controller input declarations, including nested fields, array elements and record keys. Inspect declarations when opening or describing an application.
- Require pure refinements. Use Zod’s parsed data directly without cloning or comparing it with the original input.
- Reject unknown top-level fields. Let nested Zod objects strip, retain or reject unknown keys as declared. Apply defaults on creation and preserve omitted top-level fields on PATCH.
- Compare unique values literally by default. Case-insensitive comparisons must preserve the stored values.

## Collections and controllers

A **collection** declares how a resource is exposed over HTTP. `FineServer` extends Hono directly. Use its routing, middleware and `app.request()` so people, applications and agents share one HTTP API. Avoid a parallel execution context or second collection CRUD interface. See the [local persistence example](examples/07-model-persistence.ts).

1. In [collection.ts](src/collections/collection.ts), accept a resource schema, optional path and optional controller class. Resolve static `createInput`, `updateInput` and `omit` before constructing the controller. Derive unspecified input schemas from the model.
2. Register standard routes directly in `FineServer.register()`. Keep route order relative to application middleware. Resolve links after registration so targets and lazy schemas can be declared later.
3. In `web/middleware/`, set `requestId`, `elapsedMs` and the resolved Multi tenant, where applicable, on Hono’s typed context `c`. Pass it directly to controllers. Resolve further data and scope as needed. Keep request state on `c` because a collection shares its controller across requests.

Put business logic in [controller overrides](README.md#customize-a-controller). Check it before returning `super.create()` or `super.update()`, forwarding all parent IDs. Avoid lifecycle hooks. Validate submitted values and the complete record before persistence. A later failure could report an error for a committed write. After persistence, only select response fields.

Derive `visibleFields` from top-level model keys, excluding `password` and the controller’s `omit` list. Use that set for registered responses, field selection, query eligibility, inclusion and output documentation. Preserve nested values unchanged. Direct callers receive model records and must select what they expose.

### Availability and deletion

`Resource.enabled` defaults to true. Apply that filter before counting and paging unless the caller filters explicitly on `enabled`. Custom datastores must treat missing values on older records as true for filtering and sorting. Allow reads by ID and updates so callers can re-enable records.

A **relationship** is a declared parent or reference. Check new and changed links at write time against enabled targets in the same owner scope. Preserve existing links, unrelated updates and inclusion when a target becomes disabled. Hidden foreign keys still require integrity checks.

Require `deletable: true` for HTTP and direct controller deletion. Reject a cascade at startup unless the dependent collection opts in. See [parent and reference policies](README.md#parents-and-references).

### Access and tenant isolation

**Treat all reachable collections, actions, MCP tools, tenant management and documentation endpoints as public.** Tool enrollment grants no access protection. Enforce access outside SeemsFine [before deployment](README.md#before-you-deploy-or-upgrade). Application `app.use()` middleware runs after built-in documentation, MCP and tenant handlers. Hostname resolution selects the data owner. It cannot authenticate the caller.

- Reserve `tenants` in Solo and Multi. Use [TenantResource](src/models/tenant.ts) for deployment-owned registrations. Require lowercase domains on POST and PATCH. Enforce uniqueness and indexed equality lookup.
- In Multi, use `DeploymentController` for management and keep application routes off the deployment host. Derive ownership from the registration selected by hostname. Reject tenant operations without a valid tenant ID. Never accept ownership from the body or fall back to unscoped access. See the [host and route table](README.md#one-server-two-deployment-modes).
- Isolate `{ deployment: true }`, `{ solo: true }` and each `{ tenantId }` in every datastore. Keep tenant-owned records outside deployment scope. Reject writes to missing tenants, including requests still in flight after deletion.
- Check every collection before deleting a tenant. Return `409` if any records remain. Make the check and deletion atomic with respect to tenant writes.

### Deferred authentication design

Defer the `seemsfine-mcp` skill for agents operating an existing application without source code or the CLI until SeemsFine implements both authentication and authorization.

Keep `verifyDispatch()` and `acceptDispatch()` for now. When designing authentication, revisit whether an immutable shared request context could replace the MCP `WeakMap`. Preserve the original tenant and intended registered route through `app.request()`. Confirm the registered handler ran before accepting success.

Keep authorization separate and check it after authentication. Even if the caller can access both tenants, reassigning a hostname mid-request could send the tool call to the wrong tenant.

The local Bun scripts `tenant:create` and `tenant:list` use `app.request()` to call the same registered tenant management routes in-process. These calls bypass reverse proxies, gateways and network access controls. The built-in routes run before developer `app.use()` middleware. When designing authentication and future authorization, account for these calls without assuming gateway checks ran or trusting callers just because they are local.

### Deferred collection and action atomicity

Defer `atomic` until an adapter supports the proposed datastore capability `transaction<T>(operation: () => Promise<T>): Promise<T>`. Default to `atomic: false` for both collections and actions. Reject unsupported opt-ins at startup.

With `atomic: true` on a collection, each standalone controller create, update or delete gets one transaction. An enclosing action with `atomic: true` owns a single transaction. It starts after input validation, commits only after successful output validation and rolls back on failure. All operations on the same datastore join automatically across `await` calls, without passing handles or committing independently.

The adapter isolates concurrent requests by reserving an exclusive SQL connection or MongoDB session per transaction. Run operations sequentially. Initial scope excludes retries, nested transactions, cross-datastore transactions and external side effects.

Defer SQLite opt-in and keep its integrity checks. Preventing conflicting bookings requires suitable isolation or constraints beyond rollback.

## Registered actions and MCP

Register actions with `app.action()` so HTTP, offline descriptions, OpenAPI and MCP share one declaration. GET input schemas must accept decoded query strings. Validate those strings or the JSON object for POST, PUT, PATCH and DELETE before invoking the typed handler.

Validate the handler’s result against the output schema before wrapping the parsed value in `data`. Return a generic `500` for invalid output without disclosing the result. This check runs after the handler and cannot roll back its side effects. Application developers own access checks, output visibility and recovery. Keep checks that can reject a write ahead of persistence.

Serve MCP only over HTTP at `/mcp` in Solo and on registered Multi tenant hosts. When an `Origin` header is present on an MCP request, reject it with `403` unless it matches the request URL’s origin exactly. Keep tenant management and raw Hono routes out of the tool list. Route tool calls through the same application routes so tenant scope, validation and middleware still apply. Keep [tool selection](README.md#expose-mcp-tools) independent of HTTP access and OpenAPI generation.

## Collection HTTP contract

Use `application/json`. JSON:API informs the design, but SeemsFine does not claim compliance. Keep HTTP parsing and formatting in `src/web/`. Controllers and datastores work with plain records.

### Bodies and responses

- Accept fields directly in POST and PATCH bodies. Return record fields alongside `id` without requiring `type`, an `attributes` wrapper or JSON:API media type negotiation.
- Return a record or list in `data`. Successful DELETE returns `204` with no body.
- Return failures in an `errors` array. Each error has numeric `status`, a `title` and optional `detail`.

### Filtering, sorting and pagination

Parse URL syntax in `web/query-params.ts`. Discover comparable fields in `collections/query-fields.ts`. Share query validation, page defaults and conversion to offset and limit in `collections/list-query.ts`. Routes pass resolved queries to overrides. Validate again in `super.list()` because overrides can change queries and direct callers can supply partial input.

- All comparable visible fields support filtering and sorting by default. Examples include `name` (string), `total` (number), `enabled` (boolean) and `createdAt` (ISO datetime). A response fieldset can omit a field used for filtering or sorting.
- Use comma-separated `sort` terms with `-` for descending order.
- Treat `filter[field]` and `filter[field][eq]` as equal. Support `eq` and `ne` on every filterable field. Reserve `gt`, `gte`, `lt` and `lte` for numbers and recognized ISO date and time fields.
- Combine all filters with AND, including different operators on one field. Apply the legacy `enabled` default first. Missing and null values never match, even with `ne`.
- Return `422` for hidden or unknown fields, invalid values, unsupported operators or repeated field/operator pairs. Shorthand and explicit equality count as duplicates.
- Accept `page[number]` and `page[size]`. Return `meta.pagination`. Preserve the rest of the query in `self`, `first`, `last`, `prev` and `next` links.

### GET field selection

- On item and list reads, `fields=startsAt,status` selects top-level fields. Omit `fields` for all visible fields. Always keep `id` if visible. An empty `fields=` selects only that ID, or no fields if hidden.
- Apply visibility even to custom controller results. Return `422` for repeated selectors, empty names in a list, malformed selectors and hidden or unknown fields.
- Select independently for each included relationship with `fields[stylist]=name`. Use its inclusion alias, including any `as` override. Return `422` for selectors naming relationships absent from `include`.
- Check target visibility before lookup, even for empty lists or null links. Apply each relationship’s selection after the shared read.

### GET inclusion

An **inclusion** expands an eligible relationship [inline](README.md#why-we-include-related-records-inline) on an item or list. Nested inclusion and normalized responses are deferred.

- Expand one level with `include=location,stylist`. Derive `stylist` from `stylistId`, allow an explicit `as` alias and reject unresolved collisions at startup. Treat `include=` as no expansion.
- Keep visible foreign keys unless the fieldset excludes them. Expand `stylist` even if the fieldset omits `stylistId`. An absent or null reference expands to `null`. Never expose hidden fields or IDs.
- Return `422` for repeated `include` parameters, malformed paths, hidden links and unknown links.
- Batch reads within the current owner scope. Custom datastores must implement `DatastoreOperations.getByIds(collection, ids)` and return a map of found records keyed by ID.
- Dispatch each distinct target through its GET route so middleware and custom controllers see the correct tenant and parent IDs. Apply the target’s field selection to every included record.
- Return `403` on expansion when an outer Hono app copies routes with `route()`. Internal reads cannot run the outer middleware. This protects route integrity only. Forwarded requests can still expand links.

## Startup and shared services

Only one `FineServer` can be active per process. Await `app.close()` before opening another. Keep configuration and logging available across restarts.

1. `await app.open()` initializes configuration, logging and storage in order. Inspect schema declarations and resolve relationships before installing datastore constraints. Cache successful schema inspection. An unregistered collection performs that check on its first direct write.
2. By default, prepare the [application snapshot and OpenAPI document](#application-metadata-and-openapi) before publishing the connection. Publish only after startup succeeds.
3. Withdraw the datastore when shutdown begins. Keep the connection check in `c.var.getDatastore()` so in-flight requests cannot switch servers. Close server-owned connections on failure or shutdown. Callers close connections they supply.

### Test isolation

Give every test fresh, isolated storage, including Multi tenant registrations. Clean up even when a test fails. Use and dispose of only test-owned resources. Verify through public requests that committed writes and tenant registrations never carry over to the next test, even after a failed test. Isolation must work without transaction rollback.

Keep shared starter test setup in the application’s `tests/setup.ts`. Run tests serially because only one `FineServer` can be active per process. Require SQLite’s `:memory:` path and reject file-backed configuration before `app.open()`. Open a fresh server-owned connection for each test and await `app.close()` after each test.

Require the same verified isolation before supporting any future adapter. For example, use a unique PostgreSQL schema per test with every connection scoped to it, or a unique MongoDB database per test.

### Configuration and service bindings

Import `config`, `log` and `datastore` as live named bindings from `#services` throughout the framework, including providers. Applications import from `seemsfine/services`. Read properties only after initialization. Avoid capturing services at module load. The `config` exports from `seemsfine` and `seemsfine/config` share the same binding.

Define each deployment setting’s environment variable, property, schema and default together in [deployment.ts](src/config/deployment.ts). Use function parameters for caller choices, request data and dependencies. Read configuration directly from the live binding.

For [standalone initialization](README.md#startup-and-shared-services), `initializeConfig()` validates the whole environment with `new FineConfig()`, freezes settings and prints the optional report once. `await initializeLogger()` also initializes configuration. `await openDatastore()` returns a caller-owned connection without publishing it.

### Application metadata and OpenAPI

Derive [application metadata](README.md#describe-an-application-and-generate-openapi) from the same input schemas, visible fields, query rules, relationships and constraints used by requests. Return a detached snapshot. Offline `app.describe()` reuses startup checks with separate inclusion maps and opens no datastore.

- Read `FINE_OPENAPI_ENABLED` through `config.openApiEnabled` (default `true`).
- With `FINE_OPENAPI_ENABLED=false`, skip generating and serving the built-in document. Leave `/openapi.json` available to application handlers and keep offline `createOpenApi()` available.
- Defer the snapshot until the first `app.describe()` call only when both `FINE_OPENAPI_ENABLED` and `FINE_MCP_ENABLED` are false. At shutdown, discard any cached snapshot and OpenAPI document. Schema generation can evaluate dynamic defaults, so keep them pure and safe to publish.
- Generate OpenAPI in `src/server/openapi/` using the snapshot and `src/web/response.ts`. Re-export `createOpenApi` directly from the generator through `seemsfine/web` so offline tools can avoid loading the server runtime.
- Document writable inputs and visible outputs separately for every collection and Multi tenant management. Include registered action input and output schemas. Exclude raw Hono routes. Document method-level business rules separately. Check the contract against `app.request()`.
- Serve `/openapi.json` publicly by default on Solo application hosts and the Multi documentation host. Apply each request’s origin without rebuilding schemas or mutating the shared document.
- Send `Cache-Control: private, no-cache` and a quoted `ETag` containing the SHA-256 digest of the exact document bytes served for that origin. Return `304` for a matching `If-None-Match` on GET or HEAD.

Keep the optional [Rust CLI](README.md#call-the-salon-api-from-the-command-line) in `cli/`. Cache only OpenAPI metadata per origin in the user’s cache directory. Write atomically and never store tokens. Revalidate with `If-None-Match` on every command with a cached tag. Reuse the document on `304`, validate a `200` response before replacing it and discard cached data on `no-store`, `401` or `403`. Stop on discovery errors or redirects.
