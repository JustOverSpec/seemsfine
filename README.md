<h1 align="center">
  <img src="docs/logo-horizontal.svg" width="420" alt="SeemsFine">
</h1>

<div align="center">

**Vibe-coded. Suspiciously well engineered.**

An agent-first framework for building web applications.

[Hello World](examples/01-hello-world.ts) · [All examples](examples/) · [Contributing](CONTRIBUTING.md)

</div>

---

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
| [Persistence](examples/07-model-persistence.ts) | Register a collection with `app.register()` to get HTTP routes for creating, listing, reading, updating and deleting records. |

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

## A perfectly reasonable way to build an app

Imagine starting with this.

> Build me a booking application for independent hairdressers using SeemsFine.
>
> Salons should be able to manage their staff, services, availability and bookings. Customers should be able to book appointments online.

That's a much more interesting prompt than the forty-seven paragraphs of infrastructure decisions that usually follow it.

## One booking. One HTTP API.

A customer books a haircut on your website. The salon moves the appointment in its calendar. An agent checks what time you're due in on Friday.

It would be nice if all three agreed.

SeemsFine is HTTP-first. People, applications and agents can use the same HTTP API. Today you can define a model with Zod and serve it with Hono. Even code running in the same process can call `app.request()` and go through the same middleware and routes without opening a network connection.

### Collections

Describe a booking with a Zod resource schema and declare a collection of bookings. Register it with `app.register(bookings, { authorize })` before opening the server. SeemsFine supplies the standard routes and validation. Each action is denied unless your authorization policy explicitly allows it.

You can override the collection path, validators and controller. Pass a controller class with `new Collection({ name: 'bookings', schema: Booking, controller: BookingController })`. Each collection creates one instance shared by its requests.

Extend `Controller<typeof Booking>` from `seemsfine/controllers` to access the collection through `this.collection` and get typed records from `super.get(c, id, parents)`. For nested collections, forward the final `parents` argument to every `super` call. Its type is `ParentIds` from `seemsfine/controllers`. Keep request-specific data on Hono's context `c`.

For instance, you probably have an opinion about how late someone can cancel a haircut. You probably don't have one about how to build the link to the next page of bookings.

### Parents and references

A booking belongs to a location and can refer to a stylist. Declare both relationships with collection instances.

```ts
import { z } from 'zod'
import { Collection } from 'seemsfine'
import { NamedResource, Resource } from 'seemsfine/models'

const locations = new Collection({ name: 'locations', schema: NamedResource })
const stylists = new Collection({ name: 'stylists', schema: NamedResource })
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

To create a booking, send `stylistId` and `startsAt` to `POST /locations/:locationId/bookings`. The server supplies `locationId` from the URL. Override the derived field name with `parentIdField` for irregular plurals. Parent IDs and references must accept UUID version 4. Use `z.uuid()` for any version or `z.uuidv4()` for version 4 only. References can be optional or nullable. Targets must exist in the same tenant.

Deletion defaults to `restrict` and returns 409 while dependants exist. Use `{ collection: locations, onDelete: 'cascade' }` to delete dependants with their parent. References also support `cascade`. When paths overlap, SQLite checks `restrict` before deleting any records, even if a cascade would remove the dependant.

In this example, deleting a stylist sets the booking’s `stylistId` to null. Only nullable references support `setNull`. It bypasses whole-record model refinements, so use it only when clearing the field leaves a valid record. SQLite applies these policies without invoking dependent controllers or their authorization policies.

### Unique constraints

Give each booking a case-insensitive reference and reserve a stylist's start time only while the booking is active.

```ts
import { z } from 'zod'
import { Resource } from 'seemsfine/models'

const Booking = Resource.extend({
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
```

SQLite enforces each rule per tenant. A cancellation frees the start time. Appointments with different start times can still overlap.

Both forms accept `name`, `caseSensitive` and `where`. Use `unique: true` for the defaults. String keys are case-sensitive unless you opt into ASCII case folding. Every condition in `where` must match exactly, including type and case. Missing or null key fields are exempt. A conflict returns HTTP 409 with the rule name or, by default, the field names.

### List bookings from a custom route

For nested collections, pass every ancestor ID as the final argument, keyed by its parent ID field. Direct calls never infer parents from the URL. Missing or mismatched ancestors return 404. This example uses the `Booking` schema above to find a stylist's booked appointments before 8 January 2030 (UTC).

```ts
const { records, total } = await bookings.controller.list(c, {
  filters: [
    { field: 'stylistId', value: stylistId },
    { field: 'status', value: 'booked' },
    { field: 'startsAt', operator: 'lt', value: '2030-01-08T00:00:00Z' },
  ],
}, { locationId })
```

The controller infers the datetime format from `startsAt`. Omit `operator` for equality or write `operator: 'eq'`.

For a top-level collection, `list(c)` returns page 1 with up to 20 records and no explicit sort. Set just the page size with `{ page: { size: 50 } }`. `total` counts all matches across pages.

If you override `list`, registered GET routes pass a resolved query, while direct calls pass options as supplied. Import the `QueryParams` and `QueryInput` types from `seemsfine/controllers` and forward options to `super.list(c, input, parents)` to apply defaults and validate changes.

Direct controller calls skip the registered route's authorization and output validation. Your handler must authorize the request and return only permitted fields.

### What goes over the wire?

Import `ResourceResponse`, `ListResponse` and `ErrorResponse` from `seemsfine/web` to validate HTTP responses. That entry point also provides the `PaginationParams` and `QueryParams` schemas. For direct datastore operations, import `ListFilter`, `ListSort` and `ListPage` from `seemsfine/datastores`.

SeemsFine borrows `data`, `errors`, sorting and pagination links from JSON:API. To show booked appointments on the salon calendar for 7 January 2030 (UTC), include midnight on the 7th and exclude midnight on the 8th.

```http
GET /bookings?filter[status]=booked&filter[startsAt][gte]=2030-01-07T00:00:00Z&filter[startsAt][lt]=2030-01-08T00:00:00Z&sort=startsAt
```

Every filter must match. Follow `links.next` until it's `null`. Each page keeps the same filters and sort order.

`filter[status]=booked` is shorthand for `filter[status][eq]=booked`. Use `ne` for “not equal”. Numbers and recognized ISO date and time fields also support `gt` (greater than), `gte` (at least), `lt` (less than) and `lte` (at most). Missing and null values never match, even with `ne`.

Filters compare ISO timestamps by instant, accounting for offsets and fractional seconds. When the schema allows timestamps without a time zone, filters treat them as UTC. Time-only fields compare by clock time.

On a list or a single record, use `fields` to select the fields you need. For example, `GET /bookings?fields=startsAt,status` returns each appointment's start time, status and ID. Omit `fields` for all permitted fields or use `fields=` for just the ID. If the output validator hides the ID, it stays hidden.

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

The primary `fields` selection can omit `stylistId` and still include `stylist`. Without a fieldset, both appear. An absent or null reference expands to `null`. Each included record uses its own GET authorization and output rules. If a read is denied, the whole request returns `403`.

Serve inclusion requests through `FineServer` directly. When another Hono app registers it with `outer.route()`, an expansion returns `403` because internal reads cannot run the outer app's middleware. Ordinary reads still work. If a proxy or fetch handler forwards requests to `FineServer`, enforce read permissions on `FineServer` itself.

By default, `stylistId` becomes `stylist`. Use `{ collection: stylists, as: 'artist' }` to expose it as `artist` instead. An empty `include=` expands nothing. Unknown names, nested paths and repeated `include` parameters return `422`.

In a [JSON:API compound document](https://jsonapi.org/format/1.1/#document-compound-documents), ten bookings with Sarah can share one stylist record in the top-level `included` array. The client matches each relationship to that record by `type` and `id`. That's useful for a shared cache. Inline inclusion repeats Sarah's details in each booking. We accept that extra data so you can pass a single booking to a component without also passing a lookup table.

[JSON:API sparse fieldsets](https://jsonapi.org/format/1.1/#fetching-sparse-fieldsets) select fields by resource type, including relationship fields. If `author` and `editor` both point to `users`, one `fields[users]` selection applies to both. SeemsFine selects fields by relationship name. Request both names and only the author's email with `include=author,editor&fields[author]=name,email&fields[editor]=name`.

Use the same name in `include` and `fields[...]`, including any `as` override. Omit the relationship fieldset for all permitted fields or use `fields[stylist]=` for just the ID if visible. A fieldset for a relationship you didn't include returns `422`.

See the [collection HTTP contract](CODING_STANDARDS.md#collection-http-contract) for the full query rules.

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

**Multi** serves each tenant on a registered hostname. Try the [deployment example](examples/04-deployment-modes.ts) locally with `FINE_DEPLOYMENT_MODE=MULTI bun examples/04-deployment-modes.ts`. It registers Blue and Green in memory using private, in-process requests. Visit `http://blue.seemsfine.localhost:3000/` and `http://green.seemsfine.localhost:3000/` to see the same handler greet each tenant.

With `FINE_DEPLOYMENT_DOMAIN=example.com`, the hostname determines which routes are available.

| Host | Method and path | Purpose |
| --- | --- | --- |
| `deployment.example.com` | `GET /tenants`, `POST /tenants` | List or register tenants. |
| `acme.example.com` | `GET /tenant`, `PATCH /tenant`, `DELETE /tenant` | Manage Acme's registration. |
| `acme.example.com` | Application routes such as `GET /bookings` | Work with Acme's records. |

Tenant management is denied by default. Supply `new FineServer({ authorizeTenants })` and verify the caller in `authorizeTenants(c, action)` before returning `true` for the requested action. The built-in routes run before middleware you add with `app.use()`. A registered hostname identifies the tenant and grants no permissions. Application collections still need their own policies.

To register Acme, send `{"name":"Acme","domain":"acme.example.com"}` to `POST /tenants` on the deployment host. Each [TenantResource](src/models/tenant.ts) has a unique lowercase domain one label below the deployment domain. The labels `deployment` and `docs` are reserved. Unknown tenant hosts return `404`.

Read the resolved tenant from `c.var.tenant`. Its UUID owns the tenant's data and stays the same when you change its domain. Deleting a tenant with records returns `409`. The framework reserves the collection name `tenants` in both modes.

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
