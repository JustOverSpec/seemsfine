# Request context and middleware

Read the request ID, measure elapsed time and find the data owner inside a Hono handler or controller override.

## RequestContext

`RequestContext` is Hono’s `Context<ServerEnv>`. Import the type from `seemsfine` or `seemsfine/middleware`. A controller receives the same `c` as its route. Store per-request state on this context because the controller instance is shared.

| Value | Type | Meaning |
| --- | --- | --- |
| `c.var.requestId` | `string` | Correlation ID echoed in `X-Request-Id`. Callers can supply it. |
| `c.var.elapsedMs()` | `number` | Milliseconds since request context initialization, measured with `performance.now()`. |
| `c.var.tenant` | `Readonly<TenantResource> \| undefined` | Frozen registration on a resolved Multi tenant host. Undefined in Solo and on the deployment host. |
| `c.var.getDatastore()` | `Datastore` | Connection for this server opening. Throws if the server closed, even after a reopen. |

`RequestVariables` contains the ID and timer only. `FineRequestVariables` is the same type under a second name in `seemsfine/middleware`. `ServerEnv` adds `tenant` and `getDatastore` to `Variables`. Import `RequestVariables` and `ServerEnv` from either path.

## Middleware order

FineServer checks readiness and binds storage before installing request context and logging. It then serves the built-in document, resolves Multi hostnames, handles management routes and checks [MCP](?page=mcp) before application middleware. Tool calls re-enter the target route through `app.request()` and run its middleware. An unready server returns 503 without a framework request ID.

> **Protect built-in routes at the gateway.** An `app.use()` added to FineServer cannot guard these earlier handlers. [Review deployment access](?page=deployment) before accepting traffic.

Install application middleware before the routes it should wrap. In the repository root, run this script with `FINE_SQLITE_PATH=:memory: bun context.ts` in Solo mode. The response contains a request ID and a nonnegative time.

```ts context.ts
import { FineServer } from 'seemsfine'

const app = new FineServer()

app.use('/timing', async (c, next) => {
  await next()
  c.header('Server-Timing', `app;dur=${c.var.elapsedMs().toFixed(2)}`)
})
app.get('/timing', (c) => c.json({ id: c.var.requestId, elapsed: c.var.elapsedMs() }))
await app.open()

try {
  const response = await app.request('/timing')

  console.log(response.headers.get('Server-Timing'), await response.json())
} finally {
  await app.close()
}
```

## Reuse middleware in Hono

`seemsfine/middleware` exports these three handlers. FineServer already installs them. A plain Hono application can use just the first two. It must [initialize logging](?page=logging) first.

| Export | Hono signature | Behavior |
| --- | --- | --- |
| `requestContext()` | Returns `MiddlewareHandler<{ Variables: RequestVariables }>` | Creates a shared timer and ID once per context. Restores the response ID header after dispatch. |
| `httpLogging` | `MiddlewareHandler<{ Variables: RequestVariables }>` | Pass directly to `use` after `requestContext()`. Logs one finalized response per context after `next()`. |
| `domain()` | Returns `MiddlewareHandler<ServerEnv>` | Requires initialized config and a bound datastore getter for tenant lookup. Applies [Multi hostname rules](?page=tenants) whenever invoked. FineServer skips it in Solo. |

```ts
import { Hono } from 'hono'

import type { RequestVariables } from 'seemsfine/middleware'
import { httpLogging, requestContext } from 'seemsfine/middleware'
import { initializeLogger } from 'seemsfine/services'

await initializeLogger()
const app = new Hono<{ Variables: RequestVariables }>()

app.use(requestContext())
app.use(httpLogging)
app.get('/', (c) => c.text(c.var.requestId))
console.log(await (await app.request('/')).text())
```

## Request IDs and host lookup

Hono’s request ID middleware accepts a nonempty `X-Request-Id` up to 255 characters containing ASCII letters, digits, underscore, hyphen or `=`. Otherwise it generates a UUID. Treat IDs as correlation data. They prove neither identity nor uniqueness.

`domain()` parses the request URL. An unparseable URL raises HTTP 400. An unknown, ambiguous or invalid registration returns 404. The deployment host continues with no tenant. Replacing the selected tenant on `c` breaks the identity check and scoped collection access returns 403. Use a [controller](?page=controllers) to derive scope instead of accepting an owner ID from a client.
