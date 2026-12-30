# FineServer and shared services

Register routes on a Hono application, prepare its database and use the same request path in tests and over HTTP.

## Construct a server

`new FineServer(options?)` from `seemsfine` extends `Hono<ServerEnv>`. It passes Hono constructor options through, including `strict`, `router` and `getPath`. Leave path handling at its defaults to match generated URLs. Construction installs built-in handlers but reads no settings and opens no database.

By default, the server opens configured SQLite storage. Pass `{ datastore }` to supply an existing [Datastore](?page=datastores). You own that connection on success, failure and shutdown. Configure OpenAPI and MCP independently through [environment variables](?page=configuration).

> **Access is public.** Keep development servers on loopback. Before exposing the application, [protect every host](?page=deployment). Application middleware cannot guard built-in documentation, MCP or tenant management.

This complete script runs a request without listening on a port. Run it with `FINE_SQLITE_PATH=:memory: bun probe.ts` in the repository root in Solo mode.

```ts probe.ts
import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'
import { config, datastore, log } from 'seemsfine/services'

const app = new FineServer()

app.register(new Collection({ name: 'orders', schema: NamedResource }))
await app.open()

try {
  await datastore.ping()
  const response = await app.request('/orders')

  log.info({ mode: config.deploymentMode, status: response.status }, 'Orders checked')
  console.log(await response.json())
} finally {
  await app.close()
}
```

Expect status 200 and an empty `data` array. For a listening application, see [Build the Orders API](?page=orders).

## Register routes

`app.register(collection: Collection, options?: RegistrationOptions): void` adds [collection operations](?page=http) in Hono registration order. The optional settings select [MCP tools](?page=mcp). Use [app.action()](?page=actions) for a named operation with its own input and output.

Call `app.use(path, handler)` before registration to wrap the matching routes. Add custom handlers with `app.get`, `app.post` and the other Hono methods. Finish defining routes before opening or dispatching the first request.

Duplicate collection names, the collection name `tenants` and overlapping paths on the same method raise `TypeError`. For example, `GET /orders/recent` overlaps `GET /orders/:id`. Registration checks collection and item paths against existing routes. Check custom routes added later yourself.

When MCP is enabled, `/mcp` is reserved for the built-in handler. Multi also reserves `/tenant` and `/tenants` for management. Registration during startup, while open or while closing throws an error.

`await app.describe(): ApplicationDescription` checks the registrations and returns a detached [snapshot](?page=openapi). It works before opening a connection.

## Open and dispatch

`app.open(): Promise<void>` reserves the single active server slot. Concurrent opens of the same instance share initialization. A second instance gets `ConfigurationError` until the first closes.

1. Initialize settings, check reserved paths and load the logger.
2. Use the supplied datastore or open configured storage.
3. Check declarations and relationships. Install unique rules, then relationship rules.
4. Prepare [OpenAPI](?page=openapi) and MCP as enabled, then publish the connection.

An initialization failure rejects `open()`, releases the reservation and closes server-owned storage. Fix the cause before retrying. Successful earlier constraint installations can persist even if a later step fails.

`app.request(input, init?, env?, executionCtx?)` accepts a path, URL or Request and returns a Response or a promise of one. Use `await` in either case. A relative path uses `http://localhost`. Pass an absolute tenant URL in [Multi](?page=tenants). `app.fetch(request, env?, executionCtx?)` is the Hono fetch handler. Opening prepares services. Bun starts the listener when it runs the default-exported app as an entry point.

Before readiness and after shutdown, requests get `503` before normal request logging. See the [request lifecycle](?page=lifecycle).

## Read server properties

| Getter | Type | Availability |
| --- | --- | --- |
| `app.config` | `FineConfig` | Live settings. Read properties after configuration initializes. |
| `app.hostname`, `app.port` | `string`, `number` | Configured listen IP and port after initialization. |
| `app.logger` | `FineLogger` | Shared logger. Throws unless this server is ready. |
| `app.datastore` | `Datastore` | Active connection. Throws unless this server is ready. |

## Close and reopen

Stop accepting requests and drain active handlers first. If you used `Bun.serve` yourself, await `listener.stop()` before `app.close()`. FineServer owns neither that listener nor draining.

`app.close(): Promise<void>` withdraws storage immediately and waits for pending startup and server-owned connection cleanup. Repeated closes are safe. A reopen of the same instance waits for cleanup. An old request cannot acquire a new connection via `c.var.getDatastore()`. In-memory data disappears when its connection closes.

## Use services without a listener

Import named bindings from `seemsfine/services`. Reading a service property too early throws. Avoid copying a binding into a variable at module load. A saved placeholder stays a placeholder.

| Export | Lifetime and result |
| --- | --- |
| `initializeConfig(): void` | Validate the entire environment and publish frozen `config: FineConfig` once. Invalid settings throw [ConfigurationError](?page=configuration). |
| `initializeLogger(): Promise<void>` | Initialize config and publish `log: FineLogger`. Concurrent callers share setup. A failed backend load can be retried. |
| `datastore: Datastore` | Available only from successful open until close begins. For a separate connection use [openDatastore](?page=datastores). |

Settings and logging survive server restarts in the process. Start a new process to change settings. This standalone script uses no database.

```ts
import { config, initializeLogger, log } from 'seemsfine/services'

await initializeLogger()
log.info({ mode: config.deploymentMode }, 'Settings loaded')
```
