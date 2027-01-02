<h1 align="center">
  <img src="docs/logo-horizontal.svg" width="420" alt="SeemsFine">
</h1>

<div align="center">

**Vibe-coded. Suspiciously well engineered.**

An agent-first framework for building web applications.

[Developer guide](docs/README.md) · [Hello World](examples/01-hello-world.ts) · [All examples](examples/) · [Contributing](CONTRIBUTING.md)

</div>

---

## Start a salon app

Solo and Multi both start with the [full salon](examples/salon/src/app.ts). Create stylists and services, check availability, then [book or cancel an appointment](#a-perfectly-reasonable-way-to-build-an-app).

With Bun and the [standalone `seemsfine` binary](#call-the-salon-api-from-the-command-line) on your path, choose a destination that doesn’t exist yet. The CLI resolves relative paths from your current directory. The full destination path must be valid UTF-8. Solo serves one tenant by default. For Multi, use `seemsfine new salon --multi` instead.

```sh
seemsfine new salon
cd salon
```

The CLI creates the app offline using the generator and salon files bundled with that binary version. You don’t need a framework checkout or Rust to create or run the app.

**From a framework checkout**, you can use Bun directly. Run these commands from the repository root with a new destination outside the checkout. For Multi, use `bun run new ../salon --multi` instead.

```sh
bun run new ../salon
cd ../salon
```

Both commands print the app’s `path`, `mode` and next `steps` as JSON. From the app directory, install dependencies, run the tests and start the server. `bun install` uses Git to fetch the pinned revision from the public `JustOverSpec/seemsfine` repository over HTTPS. No GitHub credentials are required.

```sh
bun install
bun test
bun run dev
```

Commit the app’s `bun.lock`. **Keep the server on loopback** because there’s no authentication. For Solo, open another terminal, create a stylist and look for Alex in the list’s `data` array.

```sh
curl --json '{"name":"Alex"}' http://127.0.0.1:3000/stylists
curl http://127.0.0.1:3000/stylists
```

From the app root, `bun run describe` and `bun run openapi` print JSON offline without starting the server or opening storage.

**For Multi**, run these commands from the app root. Register Blue once with `bun run tenant:create "Blue" blue.seemsfine.localhost` and list registrations with `bun run tenant:list`. Both run locally without a listener. Follow the generated README to call `/stylists` on Blue’s host.

### Add a booking screen to Solo

Solo and Multi both start without Studio. You can add a React 19 and TypeScript booking screen to a new or existing generated Solo salon that retains `src/app.ts`, `src/actions/availability.ts` and `FINE_DEPLOYMENT_MODE=SOLO` in `.env`.

Leave the API running. In another terminal at the app root, use the CLI, Bun and Node 24.

```sh
seemsfine studio .
cd studio
bun install
bun run dev
```

The CLI creates only `studio/` offline and stops if that path already exists. Open the URL Vite prints. The [project guide](cli/studio/README.md) ships as `studio/README.md` and shows how to add a service, check availability and book a visit. Reload after adding records. Agents can find the guide through `studio/AGENTS.md`.

## Run the developer guide

Build and test an Orders API, look up the public package exports or open an OpenAPI 3.1 document in Scalar. From this checkout, run the following commands with Bun.

```sh
cd docs
bun install --frozen-lockfile
bun run dev
```

Open the local URL Vite prints and choose **Get started** (`?page=start`). See the [documentation instructions](docs/README.md) for static builds and the standalone API browser.

**Keep examples on loopback.** Collection routes, tenant management and the API document are public by default. [Protect each host before deployment](#before-you-deploy-or-upgrade).

## You have an idea.

You've opened your favorite AI coding tool, described your app and, twelve minutes later, you have something that looks remarkably like a working product.

Lovely.

How are passwords stored? When do sessions expire? Can one customer access another customer's data? What happens when the database goes away?

Did you remember CSRF protection?

Did your agent?

**SeemsFine is for all the things you forgot to ask your agent for.**

## What's in the box?

The decidedly unglamorous things that make good applications good.

| Feature | What you get |
| --- | --- |
| [Web](examples/01-hello-world.ts) | Hono routes and middleware on `FineServer`. |
| [Errors](examples/02-error-handling.ts) | Consistent JSON errors when a request goes wrong. |
| [Logging](examples/03-request-context.ts) | Request IDs, logs and timings to find out what went wrong. |
| [Deployment modes](examples/04-deployment-modes.ts) | Solo for one tenant. Multi for multiple tenants. |
| [Databases](examples/05-database-connectivity.ts) | SQLite connections and tenant-scoped storage. |
| [Data models](examples/06-data-models.ts) | Define and validate records with Zod. |
| [Persistence](examples/07-model-persistence.ts) | Register a collection with `app.register()` to create, list, read and update records over HTTP. Opt in to deletion per collection. |
| [OpenAPI](examples/08-openapi.ts) | Inspect registered collections and generate an OpenAPI 3.1 document without opening a database. |
| [Actions and MCP](examples/09-actions.ts) | Check salon availability over HTTP and offer the same action as an MCP tool. |

**Planned features** include user accounts, authentication, password hashing, session management and CSRF protection.

You bring the interesting bits.

## Built for agents

Most frameworks were designed with a human sitting in front of a keyboard.

Increasingly, that human is sitting in front of a keyboard explaining what they'd like for lunch while an agent builds a subscription management platform.

SeemsFine gives your agent a few things it can count on.

- Predictable project structure.
- Consistent APIs and conventions.
- Sensible defaults.
- Explicit configuration.
- Documentation that agents can understand.
- Fewer opportunities to reinvent something badly.

Your agent should spend its context window understanding your application.

SeemsFine already gives every request an ID.

Give your agent the skill that fits the job.

- [SeemsFine](skills/seemsfine/SKILL.md) — Start an app and choose between collections and actions.
- [Collections](skills/seemsfine-collections/SKILL.md) — Model records, relationships, constraints and private fields.
- [Tenancy](skills/seemsfine-tenancy/SKILL.md) — Choose Solo or Multi and keep each tenant's data separate.
- [Testing](skills/seemsfine-testing/SKILL.md) — Exercise the HTTP API with Bun and `app.request()`.

Ask your agent to read the relevant `SKILL.md` directly or copy its directory into the project skills folder your coding tool uses. Neither approach requires a global install.

### Look up framework APIs offline

Connect your coding agent to the [developer MCP catalogue](docs/pages/skills.md#developer-mcp-catalogue) over stdio. Before creating an app, run `bun run dev:mcp` in an installed framework checkout. For an existing app, configure its own `node_modules/.bin/seemsfine-dev-mcp` as the command to match the installed package. Neither needs a running app, a database or a network connection.

Ask for `get({ topic: "controllers" })` to see the public imports and signatures. Add `section: "example"` for runnable TypeScript or `section: "docs"` for the relevant guide section. Use `search` only when the topic is unclear. The separate [application MCP endpoint](#expose-mcp-tools) calls a running app over HTTP.

## A perfectly reasonable way to build an app

Imagine starting with this.

> Build me a booking application for independent hairdressers using SeemsFine.
>
> Salons should be able to manage their staff, services, availability and bookings. Customers should be able to book appointments online.

That's a much more interesting prompt than the forty-seven paragraphs of infrastructure decisions that usually follow it.

The [salon starter](examples/salon/src/app.ts) brings stylists, services and bookings together. The smaller [single-chair example](examples/09-actions.ts) focuses on one availability action.

Appointments last one hour and start on the hour in UTC. The [checkout launcher](examples/salon/app.ts) binds to loopback. From the repository root, start it in Solo mode with MCP off and a fresh in-memory SQLite database.

```sh
FINE_DEPLOYMENT_MODE=SOLO FINE_MCP_ENABLED=false FINE_SQLITE_PATH=:memory: bun examples/salon/app.ts
```

Try your first booking at `http://127.0.0.1:3000`. Send JSON bodies with `Content-Type: application/json`. Replace the placeholders below with the `data.id` from each successful POST.

| Step | Request |
| --- | --- |
| Create a stylist and a service | POST `{"name":"Sam"}` to `/stylists` and `{"name":"Cut"}` to `/services`. |
| Check a slot | `GET /availability?stylistId={stylistId}&startsAt=2030-01-07T10:00:00Z` should return `{"data":{"available":true}}`. |
| Book it | `POST /bookings` with `{"stylistId":"{stylistId}","serviceId":"{serviceId}","startsAt":"2030-01-07T10:00:00Z"}`. Repeat while booked to see `409`. |
| Free the slot | `PATCH /bookings/{id}` with `{"status":"cancelled"}`. Check availability again, then repeat the booking POST to verify the slot is free. |

The [starter tests](examples/salon/tests/) make in-process requests. Run them with the [framework checks for Multi and local startup](tests/examples/salon.test.ts) from the repository root, even with the server stopped.

```sh
bun test examples/salon/tests tests/examples/salon.test.ts
```

## One booking. One HTTP API.

A customer books a haircut on your website. The salon moves the appointment in its calendar. An agent checks what time you're due in on Friday.

It would be nice if all three agreed.

SeemsFine is HTTP-first. People, applications and agents can use the same HTTP API. Today you can define a model with Zod and serve it with Hono. Even code running in the same process can call `app.request()` and go through the same middleware and routes without opening a network connection.

### Before you deploy or upgrade

**SeemsFine provides no authentication.** Collection routes, actions, `/mcp`, Multi tenant management and the OpenAPI document are public by default. Anyone who can reach them can invoke tools and actions, read and change records, use available DELETE routes, manage tenant registrations over HTTP and inspect published schemas. A tenant hostname selects whose data the request uses. It does not identify the caller.

If you're upgrading, remove the old registration and server access callbacks. SeemsFine no longer calls them. Before exposing the server, enforce access at a trusted gateway or reverse proxy and block direct connections that bypass it. Protect every host, including the deployment and documentation hosts. For local development, bind to loopback with `FINE_SERVER_LISTEN_IP=127.0.0.1`. Middleware you add with `app.use()` runs after the built-in documentation, MCP and tenant handlers and cannot protect them.

Review [what the document exposes](#serve-the-document-over-http) or disable the built-in route with `FINE_OPENAPI_ENABLED=false`.

### Collections

Describe a booking with a Zod resource schema and declare a collection of bookings. Register it with `app.register(bookings)` before opening the server. SeemsFine supplies the standard routes and validation.

Override the path with `path` or pass a [custom controller class](#customize-a-controller) with `controller`. Each collection creates one controller instance shared by its requests. Access the collection through `this.collection` and keep request-specific data on Hono's context `c`. For nested collections, forward the final `parents` argument to every `super` call.

### Disable or delete a record

When a stylist leaves a salon, you probably want to keep their past bookings. Send `{"enabled":false}` to `PATCH /stylists/{id}`. The stylist disappears from the default list and can no longer be assigned to new bookings. Existing bookings keep their stylist, including when you request `include=stylist`.

Every `Resource` starts with `enabled: true` unless you supply `false`. Older records without the field count as enabled. Use `GET /stylists?filter[enabled]=false` to list disabled stylists. You can still read one by ID and send `{"enabled":true}` to the same PATCH route to bring them back. Disabling a record does not revoke access or release unique values.

**Upgrading an existing application?** Add `deletable: true` to each collection that needs a DELETE route. Otherwise, DELETE returns `404`.

### Validate the values you receive

Send values in their declared types. For example, a numeric price accepts `{"price":25}` and rejects `{"price":"25"}` with `422`.

When upgrading, remove coercion, normalization and transforms such as `z.coerce.number()`, `.trim()`, `.toLowerCase()` and `.transform(Number)`. SeemsFine rejects these declarations when describing or opening the application. To reject a blank string while preserving spaces around text, use `z.string().regex(/\S/)`, as in the [order example](examples/06-data-models.ts).

SeemsFine uses the values Zod returns. Even with normalization off, `z.url()` trims surrounding whitespace and removes tabs and line breaks. When used for record keys, it can collapse distinct keys into one.

POST and PATCH reject unknown top-level fields. Nested objects follow their Zod schemas, including objects inside arrays. By default, `z.object()` strips unknown keys. Use `z.strictObject()` to reject them with `422` or `z.looseObject()` to keep them. A custom controller input schema runs before the complete model, so both schemas must allow a key for it to survive.

Keep refinements pure. A refinement that mutates its input can change a caller’s data or the stored record. Use schema defaults to supply omitted fields on creation. A PATCH leaves omitted top-level fields alone.

### Parents and references

A booking belongs to a location and can refer to a stylist. Declare both relationships with collection instances.

```ts
import { z } from 'zod'
import { Collection } from 'seemsfine'
import { NamedResource, Resource } from 'seemsfine/models'

const locations = new Collection({ name: 'locations', schema: NamedResource })
const stylists = new Collection({ name: 'stylists', schema: NamedResource, deletable: true })
const bookings = new Collection({
  name: 'bookings',
  schema: Resource.extend({
    stylistId: z.uuid().nullable(),
    startsAt: z.iso.datetime(),
  }),
  parent: locations,
  references: {
    stylistId: { collection: stylists, onDelete: 'setNull' },
  },
})
```

Register all three collections in any order before `app.open()`. Startup checks that the exact target instances are registered and rejects cycles. Declare targets before using them. Self-references and callbacks are unsupported.

To create a booking, send `stylistId` and `startsAt` to `POST /locations/:locationId/bookings`. The server supplies `locationId` from the URL. Override the derived field name with `parentIdField` for irregular plurals. Parent IDs and references must accept UUID version 4. Use `z.uuid()` for any version or `z.uuidv4()` for version 4 only. References can be optional or nullable. New links require an enabled target in the same tenant. Existing links to a disabled target can remain when you edit another field.

The default `onDelete` policy is `restrict`. It returns `409` while dependants exist. With `onDelete: 'cascade'` on a parent or reference, deleting the target deletes its dependants too. Every dependent collection that can be deleted this way must declare `deletable: true` or startup fails. When paths overlap, SQLite checks `restrict` before deleting any records, even if a cascade would remove the dependant.

In this example, deleting a stylist sets the booking’s `stylistId` to null. Only nullable references support `setNull`. It bypasses whole-record model refinements, so use it only when clearing the field leaves a valid record. SQLite applies these rules without invoking dependent controllers.

### Unique constraints

Give each booking a case-insensitive reference and reserve a stylist's start time only while the booking is active.

```ts
import { z } from 'zod'
import { Resource } from 'seemsfine/models'

export const Booking = Resource.extend({
  reference: z.string().meta({ constraints: { unique: { caseSensitive: false } } }),
  stylistId: z.uuid(),
  startsAt: z.iso.datetime({ precision: 0 }),
  status: z.enum(['booked', 'cancelled']),
}).meta({
  constraints: {
    compoundUnique: [
      { name: 'stylistStart', fields: ['stylistId', 'startsAt'], where: { status: 'booked' } },
    ],
  },
})

export type Booking = z.infer<typeof Booking> // Type of a validated booking record.
export type BookingModel = typeof Booking // Type of the Zod schema used by booking controllers.
```

SQLite enforces each rule per tenant. A cancellation frees the start time. Appointments with different start times can still overlap.

Both forms accept `name`, `caseSensitive` and `where`. With `unique: true`, the order references `"  A123 "` and `"A123"` are distinct. Repeating either exact value causes a conflict. Setting `caseSensitive: false` folds ASCII case for comparison and leaves the stored text unchanged. Every condition in `where` must match exactly, including type and case. Missing or null key fields are exempt. A conflict returns HTTP 409 with the rule name or, by default, the field names.

### Customize a controller

A collection derives its default schemas from the model. POST accepts writable fields, PATCH accepts a subset, and responses omit the top-level `password` field. IDs, timestamps and parent IDs come from the server or route. A controller’s `createInput` and `updateInput` can narrow the writable fields. Declaring a read-only field, parent ID, `tenantId` or unknown field fails startup, even if the field is optional or has a default.

Mark a top-level model field as read-only with `z.string().default('issued').meta({ readOnly: true })`. The model supplies the default and clients can still read the field. POST and PATCH reject supplied values. Parent and reference IDs must be writable on the model.

Use `static readonly omit = ['secretKey']` to hide additional top-level model fields. The collection reads these names and its input schemas when you construct it. Registered routes return only visible model fields, including for custom controller results and included records. Hidden fields cannot be selected, filtered, sorted or expanded. Omitting a field leaves its stored value and write rules intact.

Visibility applies only at the top level. A visible object or array keeps all its nested values, including nested passwords. Omit the entire field if it contains private data.

Using the [booking schema](#unique-constraints) above, this salon accepts only status changes after creation, hides its internal reference and stops changes when the appointment starts.

```ts
import type { RequestContext } from 'seemsfine'
import type { ParentIds } from 'seemsfine/controllers'
import { Collection, InputValidationError } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'

class BookingController extends Controller<BookingModel> {
  static readonly createInput = Booking.pick({ reference: true, stylistId: true, startsAt: true, status: true })
  static readonly updateInput = Booking.pick({ status: true })
  static readonly omit = ['reference']

  /** Check the stored appointment time before writing so a late change cannot alter the booking. */
  override async update(c: RequestContext, id: string, input: unknown, parents: ParentIds = {}) {
    const booking = await super.get(c, id, parents)

    if (Date.parse(booking.startsAt) <= Date.now()) {
      throw new InputValidationError(422, 'The appointment has already started')
    }

    return super.update(c, id, input, parents)
  }
}

const bookings = new Collection({ name: 'bookings', schema: Booking, controller: BookingController })
```

Run business checks before returning `super.create(c, input, parents)` or `super.update(c, id, input, parents)`. A failure after persistence can leave the caller with an error even though the write succeeded. After the write, SeemsFine selects the visible fields without parsing the record again. OpenAPI describes the declared schemas. Document rules inside methods, such as the appointment cutoff, separately.

### List bookings from a custom route

Use the [bookings collection](#customize-a-controller) above to find a stylist's booked appointments before 8 January 2030 (UTC).

```ts
const { records, total } = await bookings.controller.list(c, {
  filters: [
    { field: 'stylistId', value: stylistId },
    { field: 'status', value: 'booked' },
    { field: 'startsAt', operator: 'lt', value: '2030-01-08T00:00:00Z' },
  ],
})
```

For nested collections, pass every ancestor ID as the final argument, keyed by its parent ID field. For example, call `bookings.controller.list(c, options, { locationId })` for bookings nested under a location. Direct calls never infer parents from the URL. Missing or mismatched ancestors return `404`.

The controller infers the datetime format from `startsAt`. Omit `operator` for equality or write `operator: 'eq'`.

For a top-level collection, `list(c)` returns page 1 with up to 20 records and no explicit sort. Set just the page size with `{ page: { size: 50 } }`. `total` counts all matches across pages.

If you override `list`, registered GET routes pass a resolved query, while direct calls pass options as supplied. Import the `QueryParams` and `QueryInput` types from `seemsfine/controllers` and forward options to `super.list(c, input, parents)` to apply defaults and validate changes.

Direct controller calls return model records that can include private fields. In a custom handler, return only the fields you intend to expose. Use `bookings.visibleFields` to follow the registered route’s visibility rules.

### Register an action

A salon customer wants to know whether a slot is free without seeing anyone else's booking. The [single-chair salon](examples/09-actions.ts) uses fixed slots and checks for bookings at the exact start time. It returns only an availability flag. Checking a slot does not reserve it.

Run `FINE_SERVER_LISTEN_IP=127.0.0.1 bun examples/09-actions.ts` and try `GET /availability?startsAt=2030-01-07T10:00:00Z`. With an empty calendar you get `{"data":{"available":true}}`. Send `POST /bookings` with the JSON body `{"startsAt":"2030-01-07T10:00:00Z"}`. Repeat the GET to see `{"data":{"available":false}}`.

Register the action with `app.action()` before opening the server. Declare its name, method, path, Zod input and output schemas and handler. Describe the input object with `.describe()` to tell agents when to use the tool.

GET input fields must accept decoded query strings. For example, `?count=2` supplies `"2"`, so a plain `z.number()` rejects it. POST, PUT, PATCH and DELETE take a JSON object. SeemsFine validates the input before calling `handler(c, input)` with the Hono context and typed values.

Return a plain value or a promise for one. SeemsFine validates the result against `output` and wraps the parsed value in `data`. Invalid output produces a generic `500 Internal Server Error` without exposing the invalid result. The handler has already run. SeemsFine does not roll back writes or other side effects. Your application owns access checks, the fields it returns and any recovery from failed operations.

### Expose MCP tools

The Model Context Protocol (MCP) endpoint is enabled by default (`FINE_MCP_ENABLED=true`). Read `config.mcpEnabled` after initialization. Set `FINE_MCP_ENABLED=false` to disable MCP while keeping the application routes.

Connect over HTTP only at `/mcp` on the Solo application host or a registered Multi tenant host. If an MCP request includes an `Origin` header, it must match the request URL’s origin exactly. A different origin or `Origin: null` returns `403`. Tenant management is never available as a tool.

**Tool enrollment is not authorization.** [Protect the gateway and block direct access](#before-you-deploy-or-upgrade) before exposing the server.

Protect `/mcp` itself at the gateway. Tool calls use `app.request()` internally, so they run the target route’s middleware without going back through the gateway. The internal request keeps the original URL origin and request environment. It sets `Accept` and `Content-Type` to `application/json` and forwards only `Authorization` and `Cookie` when present.

Keep method and path rewrites off tool routes. If an outer Hono app copies the routes with `route()`, MCP returns `403` because the internal request cannot run that app’s middleware.

By default, `app.register(bookings)` offers every supported operation as `<collection>_<operation>`. The operations are `list`, `get`, `create`, `update` and, only for collections with `deletable: true`, `delete`.

- `app.register(bookings, { mcpOperations: ['list', 'get'] })` offers only `bookings_list` and `bookings_get` for bookings. HTTP writes remain available.
- `app.register(bookings, { mcp: false })` leaves the collection out of MCP.
- An action uses its declared name, such as `find_availability`. Set `mcp: false` in the action declaration to omit only its tool. The HTTP route, offline description and OpenAPI entry remain.

To expand a relationship with `include`, the target collection must offer its `get` tool.

Use the tool's input schema for structured read arguments. Lists accept `filter`, `sort`, `include`, `fields` and `page`. Item reads accept `include` and `fields`. Supply `id` for get, update and delete, and any required parent IDs for nested collections. Pass writable fields directly alongside IDs for writes, without a `data` wrapper. For `find_availability`, pass `{"startsAt":"2030-01-07T10:00:00Z"}`.

### What goes over the wire?

Import `ResourceResponse`, `ListResponse` and `ErrorResponse` from `seemsfine/web` to validate HTTP responses. That entry point also provides the `PaginationParams` and `QueryParams` schemas. For direct datastore operations, import `ListFilter`, `ListSort` and `ListPage` from `seemsfine/datastores`.

SeemsFine borrows `data`, `errors`, sorting and pagination links from JSON:API. To show booked appointments on the salon calendar for 7 January 2030 (UTC), include midnight on the 7th and exclude midnight on the 8th.

```http
GET /bookings?filter[status]=booked&filter[startsAt][gte]=2030-01-07T00:00:00Z&filter[startsAt][lt]=2030-01-08T00:00:00Z&sort=startsAt
```

Every filter must match. Follow `links.next` until it's `null`. Each page keeps the same filters and sort order.

`filter[status]=booked` is shorthand for `filter[status][eq]=booked`. Use `ne` for “not equal”. Numbers and recognized ISO date and time fields also support `gt` (greater than), `gte` (at least), `lt` (less than) and `lte` (at most). Missing and null values never match, even with `ne`.

Filters compare ISO timestamps by instant, accounting for offsets and fractional seconds. When the schema allows timestamps without a time zone, filters treat them as UTC. Time-only fields compare by clock time.

On a list or a single record, use `fields` to select the fields you need. For example, `GET /bookings?fields=startsAt,status` returns each appointment's start time, status and ID. Omit `fields` for all permitted fields or use `fields=` for just the ID. If the controller omits the ID, it stays hidden.

We use `application/json` and keep fields alongside `id`. Clients can send writable fields directly in a `POST` or `PATCH` body without wrapping them in a resource document. To move an appointment, send `{"startsAt":"2030-01-04T10:00:00Z"}` to `PATCH /bookings/{id}`. You'll get the updated booking in `data`.

A strict [JSON:API 1.1](https://jsonapi.org/format/1.1/) client needs an adapter. It expects `application/vnd.api+json`, resource identifiers with `type` and `id`, and an `attributes` object for ordinary fields. SeemsFine also returns a numeric error `status` where JSON:API uses a string.

### Why we include related records inline

Use `include=location,stylist` on a single-record or list GET to expand parents and references one level. A calendar can read `booking.stylist.name` without fetching the stylist separately or looking up an ID in another part of the response.

Here's how the calendar requests one appointment from the [location’s bookings](#parents-and-references). IDs are abbreviated.

```http
GET /locations/{locationId}/bookings/{id}?fields=startsAt&include=stylist&fields[stylist]=name
```

```json
{
  "data": {
    "id": "b1",
    "startsAt": "2030-01-04T10:00:00Z",
    "stylist": { "id": "s1", "name": "Sarah" }
  }
}
```

The primary `fields` selection can omit `stylistId` and still include `stylist`. Without a fieldset, both appear. An absent or null reference expands to `null`. Each included record goes through the target’s GET handler and uses its visible fields.

Serve inclusion requests through `FineServer` directly. When another Hono app registers it with `outer.route()`, an expansion returns `403` because internal reads cannot run the outer app's middleware. Ordinary reads still work. This guard checks route integrity only. When forwarding requests through a proxy, account for related records in the response. Internal GET requests don't go back through the proxy.

By default, `stylistId` becomes `stylist`. Use `{ collection: stylists, as: 'artist' }` to expose it as `artist` instead. An empty `include=` expands nothing. Unknown names, nested paths and repeated `include` parameters return `422`.

In a [JSON:API compound document](https://jsonapi.org/format/1.1/#document-compound-documents), ten bookings with Sarah can share one stylist record in the top-level `included` array. The client matches each relationship to that record by `type` and `id`. That's useful for a shared cache. Inline inclusion repeats Sarah's details in each booking. We accept that extra data so you can pass a single booking to a component without also passing a lookup table.

[JSON:API sparse fieldsets](https://jsonapi.org/format/1.1/#fetching-sparse-fieldsets) select fields by resource type, including relationship fields. If `author` and `editor` both point to `users`, one `fields[users]` selection applies to both. SeemsFine selects fields by relationship name. Request both names and only the author's email with `include=author,editor&fields[author]=name,email&fields[editor]=name`.

Use the same name in `include` and `fields[...]`, including any `as` override. Omit the relationship fieldset for all permitted fields or use `fields[stylist]=` for just the ID if visible. A fieldset for a relationship you didn't include returns `422`.

See the [collection HTTP contract](CODING_STANDARDS.md#collection-http-contract) for the full query rules.

## Describe an application and generate OpenAPI

Run `bun examples/08-openapi.ts` from the repository root to print the [orders API](examples/08-openapi.ts) as JSON. Look for `/orders` and `/orders/{id}` under `paths`.

In your application, register the collections and actions first. You can then generate the document before `app.open()`.

```ts
import { createOpenApi } from 'seemsfine/web'

const description = await app.describe()
const document = createOpenApi(description, { title: 'Salon', version: '1.0.0' })
```

`app.describe()` initializes configuration and returns a snapshot of the deployment mode, domain, registered collections and actions. Each entry in `description.collections` includes the path, `create`, `update` and `output` schemas, `queryFields`, `relationships`, `uniqueConstraints` and `deletable`. In Multi, `description.tenants` describes the deployment’s tenant collection. Changing the snapshot leaves the application untouched.

By default, `app.open()` builds the snapshot and OpenAPI document once per startup, after installing database constraints. If generation fails, the server stays unavailable. The server defers the snapshot until the first `app.describe()` call only if you disable both OpenAPI (`FINE_OPENAPI_ENABLED=false`) and MCP (`FINE_MCP_ENABLED=false`). It reuses the snapshot until shutdown. Before startup, each call describes the current registrations without opening a database.

Zod can evaluate dynamic defaults during schema generation, including at startup. Keep those functions free of side effects and their return values safe to publish.

`createOpenApi()` describes registered collections and actions plus tenant management in Multi. Raw Hono routes are excluded from the offline description, OpenAPI and MCP.

### Serve the document over HTTP

**The OpenAPI document is public by default.** In Solo, use `GET /openapi.json` on the application host. In Multi, use the reserved documentation host, for example `https://docs.example.com/openapi.json` when `FINE_DEPLOYMENT_DOMAIN=example.com`. Both support `HEAD`. Each request uses the request origin to set server URLs.

Review schemas, descriptions, examples and default values before publishing. A writable field such as `password` can appear in a request schema even when responses omit it. Zod publishes examples as written, so include only writable fields in input examples. Avoid overriding generated keywords such as `properties` and `additionalProperties` in schema metadata.

OpenAPI and MCP have independent deployment settings. `FINE_OPENAPI_ENABLED` defaults to `true`. Read `config.openApiEnabled` after initialization. Set `FINE_OPENAPI_ENABLED=false` to skip generating and serving the built-in document. You can still register your own handler at `/openapi.json`, use record and management routes and call `createOpenApi()` offline.

### Call the salon API from the command line

The standalone `seemsfine` binary can [create an app locally](#start-a-salon-app) with Bun. Its remote commands (`connect`, `inspect` and `call`) need only network access to the running server. They work without Bun or an application checkout and use OpenAPI and HTTP, with no fallback to MCP.

To build the binary from source, run Cargo from the repository root and put the binary on your path.

```sh
cargo build --locked --release --manifest-path cli/Cargo.toml
export PATH="$PWD/cli/target/release:$PATH"
```

To try the remote commands, start the [salon example](examples/09-actions.ts) in a second terminal at the repository root with Bun.

```sh
bun install --frozen-lockfile
FINE_SERVER_LISTEN_IP=127.0.0.1 bun examples/09-actions.ts
```

Back in the first terminal, pass the exact Solo origin on every remote command.

```sh
origin=http://127.0.0.1:3000
seemsfine connect "$origin"
seemsfine inspect "$origin"
seemsfine inspect "$origin" bookings_create
seemsfine inspect "$origin" --json
```

`connect` reports whether it fetched the document or found it unchanged. `inspect` lists exact operation IDs, methods, path templates and hosts. Supply an ID to see parameters, request body and responses, or use `--json` for the full document.

Check a slot, book it and check again. On a fresh server, `data.available` changes from `true` to `false`.

```sh
seemsfine call "$origin" find_availability --query startsAt=2030-01-07T10:00:00Z
seemsfine call "$origin" bookings_create --body '{"startsAt":"2030-01-07T10:00:00Z"}'
seemsfine call "$origin" find_availability --query startsAt=2030-01-07T10:00:00Z
seemsfine call "$origin" bookings_list --query fields=startsAt --query 'page[size]=1'
```

To read the booking, replace `BOOKING_ID` with the returned `data.id` in `seemsfine call "$origin" bookings_read --path id=BOOKING_ID`. Repeat `--path` for each ID in a nested route. Pass literal query names and values for the CLI to encode and a single JSON object for `--body`.

`call` writes successful JSON responses to stdout and leaves it empty for `204`. Failures exit nonzero with diagnostics, including HTTP status and API errors when available, on stderr.

In [Multi](#one-server-two-deployment-modes), pass the documentation origin on every remote command, for example `https://docs.example.com`. For tenant operations, supply a single label with `--tenant blue` to call `blue.example.com`. For deployment operations, use `--deployment` to call `deployment.example.com`.

Every remote command [revalidates the cached document](CODING_STANDARDS.md#application-metadata-and-openapi) for that origin. If discovery fails, the command stops. The CLI never uses stale metadata or replays a write.

## Startup and shared services

Importing SeemsFine and constructing a server leave the environment untouched. Call `await app.open()` to validate configuration, initialize logging and prepare the datastore in that order.

```ts
import { FineServer } from 'seemsfine'
import { config, datastore, log } from 'seemsfine/services'

const app = new FineServer()

await app.open()

try {
  await datastore.ping()
  log.info({ mode: config.deploymentMode }, 'Database connected')
} finally {
  await app.close()
}
```

These named imports are live bindings. Replace `getConfig()` with `config`, `await getLogger()` with `log` and `getDatastore()` with `datastore`. Reading a service property before initialization throws. The frozen configuration and logger stay available across server restarts. The datastore becomes available after a successful open and lasts until shutdown begins. Don't save a copy of the connection across restarts. Only one server can be active at a time. If you supplied its datastore, close that connection yourself.

For a standalone script, import `initializeConfig` or `initializeLogger` from `seemsfine/services`. Call `initializeConfig()` for settings alone or `await initializeLogger()` for both settings and logging. Neither opens a database. For a separate connection, import `openDatastore` from `seemsfine/datastores`, call `const store = await openDatastore()` and close it with `await store.close()`. This initializes configuration and leaves the server's shared datastore binding alone.

If you open SQLite with an explicit path, you can use a Solo scope without loading settings. Binding a tenant scope validates configuration so Multi can reject writes to unregistered tenants.

### Logging

After startup, `log` and `app.logger` share a `FineLogger`. Use `log.info('Ready')` for a message or `log.info({ orderId: 42 }, 'Loading order')` to include fields.

HTTP middleware logs each completed request at `info` with `requestId`, `method`, `path`, `status` and `duration` in milliseconds. The error handler logs exceptions separately. To match an application log to a request, [include the request ID](examples/03-request-context.ts) explicitly, as in `log.info({ requestId: c.var.requestId, orderId }, 'Loading order')`.

Caller fields cannot replace the process instance ID. If the fields object has a `toJSON()` method, `FineLogger` uses its result before adding the instance ID. If the method throws or returns an array, `null` or a primitive, the entry keeps the message and instance ID only. Nested values retain the backend’s usual serialization.

For an independent logger, import `FineLogger` from `seemsfine` and call `const independentLog = await FineLogger.create()`. This initializes configuration and loads the selected backend without publishing the shared logger.

## One server, two deployment modes

**Solo** is the default. It accepts any hostname, needs no tenant record and leaves `c.var.tenant` undefined. There are no built-in tenant management routes.

**Multi** serves each tenant on a registered hostname. Try the [deployment example](examples/04-deployment-modes.ts) locally with `FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_DEPLOYMENT_MODE=MULTI bun examples/04-deployment-modes.ts`. It registers Blue and Green in memory using in-process requests. Visit `http://blue.seemsfine.localhost:3000/` and `http://green.seemsfine.localhost:3000/` to see the same handler greet each tenant.

With `FINE_DEPLOYMENT_DOMAIN=example.com`, the hostname determines which routes are available.

| Host | Method and path | Purpose |
| --- | --- | --- |
| `deployment.example.com` | `GET /tenants`, `POST /tenants` | List or register tenants. |
| `acme.example.com` | `GET /tenant`, `PATCH /tenant`, `DELETE /tenant` | Manage Acme's registration. |
| `acme.example.com` | Application routes such as `GET /bookings` | Work with Acme's records. |
| `acme.example.com` | `/mcp` over HTTP | Call Acme's enabled tools. |

Protect both `/tenants` and `/tenant` [before deployment](#before-you-deploy-or-upgrade). The first lives on the deployment host and the second on every registered tenant host.

To register Acme, send `{"name":"Acme","domain":"acme.example.com"}` to `POST /tenants` on the deployment host. Each [TenantResource](src/models/tenant.ts) has a unique domain one label below the deployment domain. Submit the domain in lowercase on both POST and PATCH to match URL hostname lookups. Uppercase letters return `422`. The labels `deployment` and `docs` are reserved. Unknown tenant hosts return `404`.

Read the resolved tenant from `c.var.tenant`. Its UUID owns the tenant's data and stays the same when you change its domain. Setting `enabled` to `false` hides the tenant from the default list. Its hostname still resolves. Block requests to that host at the gateway to suspend access. Deleting a tenant with records returns `409`. The framework reserves the collection name `tenants` in both modes.

**Upgrading from an application resolver?** Remove `resolveDomain` and replace `c.var.domain` with `c.var.tenant`. SeemsFine does not import existing registrations. Before serving existing Multi data, migrate each registration into the deployment's `tenants` collection with its original owner UUID. `POST /tenants` generates a fresh UUID, so registering the same hostname alone won't reconnect existing records. Non-UUID owner keys require migrating the data to matching UUIDs too.

## Design principles

### Good practices should come as standard.

You shouldn't need to be a security engineer to know that passwords need hashing. You shouldn't need to know that passwords need hashing to have them hashed correctly, either.

### Have opinions.

There are plenty of excellent ways to build an application. SeemsFine picks a few.

### Keep things understandable.

The code your agent writes today is the code someone has to understand tomorrow.

It might even be you.

### Make the easy thing the right thing.

Especially when the person making the decision is a language model with three hundred tokens left.

## Contributing

Start with [Contributing to SeemsFine](CONTRIBUTING.md) for how to propose, build, test and review a change. The [coding standards](CODING_STANDARDS.md) cover SeemsFine's conventions.

## Is it production-ready?

Still in development.

The name is not a service-level agreement.

---

<div align="center">

**SeemsFine**

*Considerably more thought went into this than the name suggests.*

</div>
