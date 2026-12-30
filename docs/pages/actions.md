# Register an HTTP action

A customer needs to know whether a salon slot is free. An action can answer that question with one boolean while keeping other customers’ bookings out of the result.

## Try the single-chair salon

From the [installed checkout](?page=start#install-from-a-clean-checkout), start the example in Solo mode. It uses a fresh in-memory calendar and loses its bookings when you stop it.

```bash
FINE_DEPLOYMENT_MODE=SOLO FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SERVER_LISTEN_PORT=3000 bun examples/09-actions.ts
```

In another terminal, check a slot, book it and check again.

```bash
base=http://127.0.0.1:3000
slot=2030-01-07T10:00:00Z
curl -sS -w '\n' "$base/availability?startsAt=$slot"
curl -sS -w '\n' -H 'Content-Type: application/json' -d "{\"startsAt\":\"$slot\"}" "$base/bookings"
curl -sS -w '\n' "$base/availability?startsAt=$slot"
```

The first GET returns `{"data":{"available":true}}`. POST creates a booking with status `201`. The second GET returns `{"data":{"available":false}}`. Try `?startsAt=tomorrow` for a `422` validation error.

> **Keep this example local.** Anyone who can reach the server can also use the bookings collection. Checking a fixed start time neither reserves the slot nor prevents concurrent bookings.

## Declare the operation

In `examples/09-actions.ts`, `bookings` is a [collection](?page=collections) whose model includes `startsAt: z.iso.datetime({ precision: 0 })`. Register the action on the same server before `app.open()`. This excerpt uses the model’s timestamp validator for both routes.

```ts
app.action({
  name: 'find_availability',
  method: 'GET',
  path: '/availability',
  input: z
    .object({ startsAt: Booking.shape.startsAt })
    .describe('Check whether the salon has a free slot at this UTC start time.'),
  output: z.object({ available: z.boolean() }),
  handler: async (c, input) => {
    const { total } = await bookings.controller.list(c, {
      filters: [{ field: 'startsAt', value: input.startsAt }],
    })

    return { available: total === 0 }
  },
})
```

Passing the request context `c` to the [controller](?page=controllers) keeps the lookup in the current owner’s scope. The handler checks the total across pages and returns only the flag. Direct controller calls can return private fields, so choose output fields explicitly.

## Action contract

`app.action(declaration)` installs one route in Hono registration order. Import the `Action` type from `seemsfine` if you need to type a separate declaration. Register [middleware](?page=middleware) before the action it should wrap.

| Field | Contract |
| --- | --- |
| `name` | Unique action name using ASCII letters, digits, underscores or hyphens. Also the OpenAPI operation ID and default [MCP tool](?page=mcp) name. |
| `path` | One or more literal segments such as `/salon/availability`. Use the name character set in each segment. No parameters, wildcards or trailing slash. |
| `method` | `GET` reads decoded query strings. `POST`, `PUT`, `PATCH` and `DELETE` read a JSON object. |
| `input` | Zod object. Describe it with `.describe()` to tell tool users when to call the action. |
| `handler(c, input)` | Receives the Hono context and validated input. Return a value or a promise for one. |
| `output` | Zod schema for the result. SeemsFine validates it and returns `200` with the parsed value in `data`. |
| `mcp` | Defaults to `true`. Set `false` to exclude this tool while retaining HTTP and [OpenAPI](?page=openapi). |

For GET, `?count=2` supplies `"2"`. A plain `z.number()` rejects it. Repeated query keys, extra top-level fields and schema failures produce `422` before the handler runs. Malformed JSON produces `400`.

An invalid or missing result produces a generic `500` after the handler has run. Writes and external side effects can persist. Check the outcome before retrying.
