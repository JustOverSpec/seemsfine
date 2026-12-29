# Errors and JSON validation

Use the HTTP status to choose a recovery path. Inspect individual errors for the field or constraint that failed.

## HTTP failure responses

The [ErrorResponse schema](?page=http) requires a nonempty `errors` array. Registered routes and exceptions handled by FineServer use this envelope. Custom routes returning their own Response control their own body.

| Status | Typical cause | Recovery |
| --- | --- | --- |
| 400 | Malformed or empty JSON | Send a complete JSON object. |
| 403 | Invalid tenant context or rejected [inclusion](?page=queries) | Preserve the resolved context. Check how the target GET is served. |
| 404 | Unknown route, method or host, missing record, wrong parent or unavailable new link | Check host, path, owner, target availability and deletion opt-in. |
| 409 | Duplicate unique key, stale PATCH, blocked deletion or tenant still owns data | Read current state before changing or retrying the operation. |
| 412 | Application raised a failed precondition | Satisfy the application’s prerequisite. |
| 422 | Invalid input, fieldset, inclusion, filter, page or sort | Fix the indicated field or parameter. |
| 500 | Unexpected exception or server failure | Correlate the [request ID](?page=logging) with the original exception. |
| 503 | Server unready or datastore connection failure | Check startup and storage before retrying. |

Controller validation normally reports the first issue path. A PATCH with `{"total":"5"}` against [Orders](?page=orders) returns 422.

```json
{"errors":[{"status":422,"title":"validation error","detail":{"path":["total"]}}]}
```

An unmatched route names the method and path without including query values. A failed unique rule reports the rule name or joined field names. Invalid list URLs usually identify the parameter in `detail`.

## parseJson

`parseJson<T>(c: Context, schema: ZodType<T>): Promise<T>` from `seemsfine` reads JSON, awaits Zod validation and returns the parsed value. It does not enforce a media type. Use a strict schema to reject extra keys in a custom handler.

```ts
import { z } from 'zod'

import { FineServer, parseJson } from 'seemsfine'

const app = new FineServer()
const input = z.strictObject({
  quantity: z.int().positive(),
})

app.post('/quote', async (c) => {
  const { quantity } = await parseJson(c, input)

  return c.json({ total: quantity * 5 })
})
await app.open()

try {
  for (const body of ['{"quantity":2}', '{', '{"quantity":0}']) {
    const response = await app.request('/quote', { method: 'POST', body })

    console.log(response.status, await response.json())
  }
} finally {
  await app.close()
}
```

Run in Solo with `FINE_SQLITE_PATH=:memory:`. Expect 200 with `{"total":10}`, 400 with `Malformed JSON request body`, then 422 with `detail.path` equal to `["quantity"]` and `detail.code` equal to `too_small`.

Malformed JSON throws `BadRequestError`. Schema rejection throws an `InputValidationError` subclass. The handler emits an error per issue with path and code, splitting unknown keys into separate paths. Zod messages stay out of the response. Exceptions thrown by application code during parsing or refinement propagate.

## Error constructors

Import all classes below from `seemsfine`. `FineError` extends `Error`. Call `new FineError(status, title, detail?)` with a numeric status or `undefined` for 500, a required title and optional string or object detail. Instances expose `name`, `status`, `title`, `message` and `detail`. The message starts as the title.

Subclasses accept `(status?: number, title?: string, detail?: string | object)`. These are constructor defaults. Individual operations can override them.

| Class | Default status | Default title |
| --- | --- | --- |
| `ConfigurationError` | 500 | configuration error |
| `InputValidationError` | 422 | input validation error |
| `PreconditionFailedError` | 412 | precondition failed |
| `BadRequestError` | 400 | bad request |
| `DatastoreError` | 500 | datastore error |
| `ConnectionError` | 500 | failed to connect to database |
| `QueryError` | 500 | database query failed |
| `UniqueViolationError` | 409 | uniqueness violation |
| `ConstraintViolationError` | 400 | database constraint violation |
| `RecordNotFoundError` | 404 | record not found |
| `TransactionError` | 500 | database transaction failed |

The last six classes extend `DatastoreError`. All other listed classes directly extend `FineError`. For example, inside an order handler use `throw new PreconditionFailedError(412, 'Order already dispatched')` before saving. See [business rules](?page=business-rules).

## What the caller sees

> **Use public messages in client errors.** A 4xx `FineError` can expose both message and detail. Use JSON-safe details. Keep internal diagnostics out of the payload.

Only `FineError` and Hono `HTTPException` supply a declared status. An invalid status outside integer 400–599 or an unexpected exception becomes 500. A 4xx `HTTPException` uses its message and the detail `The request could not be completed`. Protocol headers such as `Retry-After` survive replacement of the original response body.

For ordinary 5xx errors, clients get a generic title and `An unexpected error occurred`. Exceptions log at warn for 4xx and error for 5xx. Request-time `ConnectionError` instead produces a generic 503 or terminates the process according to [connection error settings](?page=configuration). Direct controller and datastore calls reject with the error itself unless passed through the HTTP handler.
