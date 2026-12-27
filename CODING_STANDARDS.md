# SeemsFine coding standards

These are the conventions specific to SeemsFine. See [Contributing to SeemsFine](CONTRIBUTING.md) for how to propose, build, test and review a change.

## Naming

| Use | Convention | Example |
| --- | --- | --- |
| Product name | SeemsFine | SeemsFine documentation |
| Package imports | Lowercase | `seemsfine`, `seemsfine/config` |
| Primary framework entry points and foundational base classes | Prefix the PascalCase name with `Fine` | `FineServer`, `FineConfig`, `FineError` |
| Supporting classes, interfaces, types, models and implementation details | Use descriptive names without the `Fine` prefix | `Collection`, `Controller`, `TenantResource` |
| Environment variables | `FINE_` followed by uppercase words separated by underscores | `FINE_DEPLOYMENT_MODE` |
| Variables, functions and properties | camelCase | `app`, `config`, `deploymentMode` |

Public visibility alone does not warrant the `Fine` prefix.

Name an implementation for its capability. Qualify it when needed to distinguish alternatives, as in `SqliteOperations` for `DatastoreOperations`.

Name files for their subject and let the directory supply context. `collections/relationships.ts` resolves relationships and `datastores/sqlite/relationships.ts` enforces them. Use a distinct name for a different concept, such as `server/inclusion.ts` for expanding related records in responses.

### Function and method names

Use the shortest name that makes the action clear at the call site. Start with a verb, distinguish related operations and omit details the context supplies.

| Avoid | Prefer |
| --- | --- |
| `scope()` | `resolveTenantScope()` |
| `operations()` | `getScopedOperations()` |
| `output()` | `validateOutput()` |
| `fields()` | `selectSchemaFields()` |
| `parse()` | `validateAndPrepareRecord()` |
| `createRecord()` | `create()` |
| `updateRecord()` | `update()` |

## Comments

Every comment, including inline comments and JSDoc, must explain both **what the code does** and **why it matters**. Describe the problem it solves, the guarantee it provides or the failure it prevents. One sentence is enough when it covers both.

## Architecture for new work

Place code with the part of the framework that owns its behavior. For example, resource schemas belong in `models/` and HTTP response schemas in `web/`, even though both use Zod. Leave existing files and APIs in place unless the agreed change includes moving or replacing them.

Prefer native Hono and Zod APIs. Add abstractions only when they solve a concrete problem.

### Classes and responsibilities

Give each class one coherent responsibility. Prefer classes for framework objects such as `FineServer` and `FineConfig`, and when several operations would otherwise share state through a closure. Keep stateless helpers as standalone functions.

- Keep state and its lifecycle with the owning class. Use private instance fields such as `#owner` and `#connection` in `SqliteOperations`. Prefer a private static field for state shared across instances, such as `#active` in `FineServer`.
- Make the sequence of operations easy to follow by reading the calling method.
- Prefer inheritance when a specialized class naturally extends a more general one. For example, `BaseController` implements CRUD operations and `ResourceController` supplies tenant and parent scoping rules.
- Separate distinct concerns when that makes the code easier to understand and maintain. Avoid introducing classes or abstractions solely to reduce file length.

### Models and records

| Term | Meaning |
| --- | --- |
| Resource | A Zod schema describing one kind of application data, such as an order. |
| Record | One persisted instance of a resource. |
| Collection | A declaration of how the application exposes a resource over HTTP. |
| Relationship | A declared association between resources, subject to integrity rules. |
| Inclusion | An authorized expansion of an eligible relationship in an HTTP response. |

A hidden foreign key still requires referential integrity. Keep its relationship rules and exclude it from the collection’s eligible inclusions.

Reserve `src/models/` for persistable resources and their declarations. Keep models independent of the server, controllers, HTTP handling and datastore implementations. Define the base resource in `resource.ts` and constraint metadata in `constraints.ts`.

Export the schema and its inferred type under the same name, as in [the Order example](examples/06-data-models.ts). Compose schemas with Zod, preserve refinements and transforms, and split long validation chains across lines. Attach descriptions, examples and constraints to the fields they describe.

### Collections and requests

`FineServer` extends `Hono` directly. Use the inherited routing, middleware and request methods. Give people, applications and agents one HTTP API, including in-process calls through `app.request()`. Avoid adding a parallel execution context or a second CRUD interface for collections.

1. Define `Collection` in `src/collections/collection.ts`. Let applications supply a resource schema and explicitly override the default validators, path and controller. Construct the controller after the validators so direct calls can use it before registration.
2. Register standard collection routes directly in `FineServer.register()`, without a separate routes file.
3. Use middleware in `src/web/middleware/` to set `requestId` and `elapsedMs` on Hono's typed `Context` (`c`), plus the resolved `tenant` on Multi tenant hosts. Pass `c` straight to the controller. Resolve additional data and required tenant scope only when the operation needs them.
4. Authorize each action explicitly and deny access by default. Resolving a domain identifies where the request belongs and grants no permissions. In Multi, derive tenant scope from the registered tenant selected by the request hostname and reject tenant operations without a valid tenant ID. Never accept tenant ownership from the request body or fall back to unscoped access.
5. In `src/controllers/resource-controller.ts`, have `ResourceController` (exported as `Controller`) enforce tenant and parent scope. Keep request-based CRUD methods, record validation, persistence and output filtering in `src/controllers/base-controller.ts`. Expose only permitted fields and avoid reapplying transforms to stored values.

The [persistence example](examples/07-model-persistence.ts) registers a collection with `app.register()` and uses `app.request()` for in-process writes. Its policy allows every action for a local Solo demo only.

### Tenant ownership

Use [TenantResource](src/models/tenant.ts) for deployment-owned registrations. Reserve the collection name `tenants` in both modes. In Multi, use `DeploymentController` for tenant management and require explicit approval from `authorizeTenants(c, action)`. Keep application routes off the deployment host. See [deployment modes](README.md#one-server-two-deployment-modes) for the route table.

Custom datastores must isolate `{ deployment: true }`, `{ solo: true }` and `{ tenantId }` from one another. Deployment access never spans tenant records. Enforce domain uniqueness and support indexed equality lookup of tenant registrations. In Multi, reject writes to a missing tenant, including writes from requests still in flight after deletion. Check for data across all collections and reject deletion with `409` if any remains. Make this check and deletion atomic with respect to tenant writes.

### Collection atomicity (deferred)

Defer implementation until a datastore adapter can support it. Collections will default to `atomic: false`. With `atomic: true`, each controller call to `create`, `update` or `delete` will run in one transaction. Datastore operations within the call will join automatically. The adapter will manage connections, pooling, transactions and isolation. Preventing conflicting bookings requires appropriate isolation or constraints beyond rollback. If the adapter lacks support, reject the opt-in at startup. SQLite will retain its existing integrity checks without initially supporting this option. The first version will exclude nested transactions and automatic retries.

### Collection HTTP contract

Use JSON:API as a design reference. SeemsFine has one `application/json` contract and does not claim JSON:API compliance. Keep request parsing and response formatting in `src/web/`. Controllers and datastores work with plain records.

- Accept fields directly in `POST` and `PATCH` bodies. Keep record fields alongside `id` without requiring `type`, an `attributes` wrapper or JSON:API media type negotiation.
- Return one record or a list in `data`. A successful `DELETE` returns `204` with no body. Return failures in an `errors` array with a numeric `status`, a `title` and optional `detail` per error.
- Filter and sort only on supported fields whose stored values are visible to the caller. Use `sort` for comma-separated fields with a leading `-` for descending order.
- Accept `filter[field]` as shorthand for `filter[field][eq]`. Support `eq` and `ne` on all filterable fields. Allow `gt`, `gte`, `lt` and `lte` only on numbers and recognized ISO date and time fields.
- Combine filters with AND, including different operators on the same field. Missing and null values never match a comparison, including `ne`.
- Return `422` for hidden or unknown fields, invalid values, unsupported operators and repeated field/operator pairs. Count shorthand and explicit equality as the same operator.
- Use `page[number]` and `page[size]` for pagination. Return `meta.pagination` and preserve the rest of the query in the `self`, `first`, `last`, `prev` and `next` links.

#### GET field selection

- Select top-level fields on a single record or list with `fields=startsAt,status`. Omit `fields` for all permitted fields. Always retain `id` when permitted. An empty `fields=` selects only that ID.
- Apply field selection after output validation. Allow filtering and sorting on permitted fields even if the fieldset omits them.
- Return `422` for repeated `fields` parameters, empty names in a comma-separated list and unknown or disallowed fields. Treat hidden and unknown fields alike.
- Apply the same rules independently to each included parent or reference with `fields[stylist]=name`. Use the relationship name from `include`, including any `as` override. Reject malformed selectors and selectors for relationships absent from `include` with `422`.
- Validate each fieldset against the target's output validator before lookup, even for empty lists and null links. Select fields per relationship after the shared authorized read.

#### GET inclusion

These rules apply to the single-record and list responses. See [why we chose inline inclusion](README.md#why-we-include-related-records-inline).

- Expand one level of parents or references with `include=location,stylist`. Derive `stylist` from `stylistId`. Allow an explicit `as` override and reject unresolved name collisions at startup.
- Keep inclusion independent of field selection. Return `stylist` inline even when `fields` omits `stylistId`. Keep permitted foreign keys unless the fieldset excludes them. An absent or null reference expands to `null`.
- Batch related reads within the current tenant. Enforce each target collection's read authorization and return `403` for unauthorized inclusion. Apply field selection after output validation on every record. Never expose hidden fields or IDs.
- Run the registered read policy in each target's GET context. When there are no target IDs, check the policy with the source context. Require explicit approval even for an empty list or null links.
- Reject expansions with `403` when an outer Hono app copies the routes with `route()`. Internal reads cannot run the outer middleware. For proxies or forwarded fetch requests, enforce access on `FineServer` itself.
- Return `422` for repeated `include` parameters, malformed paths and unknown, hidden or replaced links. Treat `include=` as no expansion.
- Custom datastores must implement `DatastoreOperations.getByIds(collection, ids)` and return a map of found records keyed by ID within the current owner scope.

Nested inclusion and normalized responses are deferred. OpenAPI will describe the same HTTP contract for tools and agents.

### Dependencies and responsibilities

Declare rules alongside the data they describe, interpret them where the necessary context is available and enforce them where the guarantee can be upheld. For example, a model declares uniqueness, the collection resolves the fields involved and the datastore enforces uniqueness across records. Parsing one record cannot establish uniqueness.

The server wires the parts together. Collections use resource schemas and datastore contracts. Controllers use collection types and list query rules, datastore contracts and the request context. Keep HTTP syntax and response formatting out of collections and controllers.

Define each validation rule once and apply it wherever callers can supply or change input. Preserve parameter-specific errors and their order.

For list requests, parse URL syntax in `web/query-params.ts`, discover comparable fields in `collections/query-fields.ts` and share validation, pagination defaults and conversion to offset and limit in `collections/list-query.ts`. Registered routes pass resolved queries to overrides. Validate again in `super.list()` because an override can change the query and direct callers can supply partial input.

| Location under `src/` | Responsibility |
| --- | --- |
| `models/` | Define resources and declare field and compound constraints. |
| `collections/` | Derive validators, query capabilities, uniqueness rules and relationships from the application’s declarations. |
| `controllers/` | Coordinate resource operations and enforce tenant and parent scope. |
| `server/` | Server lifecycle, shared services and collection registration. |
| `web/` | Run HTTP middleware, parse requests, define response schemas, build pagination links and response envelopes, and translate errors into HTTP responses. |
| `datastores/` | Define list filters, sorting and page contracts. Isolate persistence by owner and enforce constraints declared by models. Keep Hono contexts, HTTP parsing and response formatting out of this layer. |
| `logging/` | Provide `FineLogger` and its backends. Keep HTTP request logging in `web/middleware/`. |
| `config/` | Define and validate configuration. |
| `errors/` | Define shared error classes. |

## Public API and lifecycle

Declare package entry points in `package.json`. Export public APIs through each directory’s `index.ts`, except for `seemsfine/services`, which exposes the live bindings and standalone initializers through `src/services.ts`. Expose shared services separately from the code that manages their availability. Keep the datastore setter internal to the server.

Use the `#` subpath imports in `package.json` for shared modules in framework code and tests. Keep nearby imports relative. Use public package names in tests of package exports and in the numbered [examples](examples/01-hello-world.ts) under `examples/`.

Only one `FineServer` can be active per process. `await app.open()` initializes configuration, logging and the datastore in order. Share the configuration and logger across successive servers. Publish the datastore only after startup succeeds and withdraw it as soon as shutdown begins. Preserve the request's connection check in `c.var.getDatastore()` so a request cannot switch to a later server's connection. Await `app.close()` before opening another server. The server closes connections it opens. Callers close connections they supply.

Use [standalone initialization](README.md#startup-and-shared-services) for scripts that need only some services. `initializeConfig()` validates settings. `await initializeLogger()` also initializes configuration. `await openDatastore()` returns a caller-owned connection without publishing it as the server's datastore.

## Configuration

Import `config`, `log` and `datastore` directly from `#services` inside the framework, including service providers, and from `seemsfine/services` in applications. Keep named imports live and read properties only after the corresponding startup step. Avoid capturing service references during module evaluation or passing configuration through parameters. The existing `config` exports from `seemsfine` and `seemsfine/config` share the same binding.

Explicit configuration initialization validates the whole environment with `new FineConfig()`, freezes the shared settings and prints the optional startup report once. Define each deployment setting’s environment variable, property name, schema and default in [deployment.ts](src/config/deployment.ts). Reserve function parameters for caller choices, request data and dependencies.

## TypeScript

Use strict TypeScript, indent with two spaces, use single quotes and target 120 columns. Omit optional semicolons. Separate type imports from value imports and put types first in each group. Group runtime and Hono imports, other packages, then local modules.

Use interfaces for capabilities such as `LoggerBackend` and type aliases for plain data.

## Tests

Follow the [testing rules](CONTRIBUTING.md#test-behavior-through-public-apis) and [run the checks](CONTRIBUTING.md#run-the-checks). Mirror `src/` under `tests/`. Exercise example routes with `app.request()` and cover invalid settings at startup.
