# Logging and request IDs

Trace one HTTP request across application events, or connect events from several server openings in the same process.

## Obtain a logger

| API | Result |
| --- | --- |
| `await app.open()` | Makes `app.logger` and `log` from `seemsfine/services` available as the same logger while ready. |
| `await initializeLogger()` from `seemsfine/services` | Initializes configuration and the shared `log` without opening storage. Returns void. |
| `await FineLogger.create()` from `seemsfine` | Returns a new `FineLogger` using shared settings. Leaves the shared logger binding alone. |

`FineLogger` has a private constructor. Setup rejects invalid settings or a missing selected dependency. The shared logger remains available after `app.close()`, while `app.logger` throws until that server reopens.

## Write an event

Each level has two signatures, `(message: string): void` and `(fields: LogFields, message: string): void`. The bound methods are `trace`, `debug`, `info`, `warn`, `error` and `fatal`. Calling `fatal` alone does not exit the process. `LogFields` is `Record<string, unknown>`.

> **Keep secrets out of logs.** Use an explicit field list. The framework does not redact arbitrary fields, request paths or exception details.

```ts
import type { LogFields } from 'seemsfine'
import { FineLogger } from 'seemsfine'

const logger = await FineLogger.create()
const fields: LogFields = { orderId: 'A123', quantity: 3 }

logger.info(fields, 'Order packed')
```

The logger adds the same generated `instanceId` to all events from this process, overriding caller values. For a top-level `toJSON` method it uses the returned field map. If serialization throws or yields an array, null or a primitive, only the message and instance ID survive. The backend handles nested serialization.

## Correlate HTTP events

The completion event `HTTP request` uses `info` with `requestId`, `method`, `path`, numeric `status` and `duration` in milliseconds. It omits query and body. The [error handler](?page=errors) logs exceptions separately, including the original error and elapsed time. Unfinished responses do not produce a completion event.

Pass `requestId` explicitly in application logs. This example calls a route in memory and prints the ID to look up in both log entries. Use Solo mode with `FINE_SQLITE_PATH=:memory:` and the default info level.

```ts
import { FineServer } from 'seemsfine'
import { log } from 'seemsfine/services'

const app = new FineServer()

app.get('/orders/:id', (c) => {
  log.info({ requestId: c.var.requestId, orderId: c.req.param('id') }, 'Loading order')

  return c.text(c.var.requestId)
})
await app.open()

try {
  console.log(await (await app.request('/orders/A123')).text())
} finally {
  await app.close()
}
```

## Select a backend

Set the [logging variables](?page=configuration) before initialization. The checkout’s frozen install includes the peers below. When packaging an application, include the selected peers at runtime even if you omit developer dependencies.

| Library | Required packages | Behavior |
| --- | --- | --- |
| `logtape` | `@logtape/logtape` | Dedicated `seemsfine` sink. Maps `warn` to `warning`. Leaves global LogTape configuration alone. |
| `pino` | `pino`, plus `pino-pretty` for pretty output | Omits default PID and hostname bindings. Removes a caller’s `level` so it cannot mask severity. |
| `evlog` | `evlog` | Initializes process-wide logging. Enables trace sampling only at the trace threshold. |

Formatting and field placement vary by backend. If request logs are missing, check that the threshold permits `info`. `FINE_SERVER_SILENT_STARTUP` affects the startup report separately.
