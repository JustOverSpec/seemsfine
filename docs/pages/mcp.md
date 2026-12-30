# Expose MCP tools

An HTTP client that speaks the Model Context Protocol (MCP) can discover and call selected collection operations and actions through `/mcp`.

## Connect to a local example

> **Protect the endpoint before sharing it.** MCP is on by default. Anyone who can reach it can use the offered tools, including writes. [Enforce access at the gateway](?page=deployment) and block direct connections.

Start a fresh [single-chair salon](?page=actions) with `FINE_MCP_ENABLED=true`. Connect an HTTP MCP client to `http://127.0.0.1:3000/mcp`. In Multi, use a [registered tenant host](?page=tenants) instead. Tenant management and raw Hono routes never appear as tools.

1. Ask the client to list tools (`tools/list`). Expect `bookings_list`, `bookings_get` and `find_availability`.
2. Call `find_availability` (`tools/call`) with the arguments below. On an empty calendar, look for `{"data":{"available":true}}` in the structured result.
3. Try `{"startsAt":"tomorrow"}`. The call should report an error. Check the tool result even when the HTTP transport succeeded.

```json
{"startsAt":"2030-01-07T10:00:00Z"}
```

## Choose which tools to offer

By default, `app.register(bookings)` offers `bookings_list`, `bookings_get`, `bookings_create` and `bookings_update`. Only a collection with `deletable: true` can offer `bookings_delete`. Pass an options object as the second argument to narrow the list. Its type is `RegistrationOptions` from `seemsfine`. The example registers only reads.

```ts
app.register(bookings, { mcpOperations: ['list', 'get'] })
```

Choose a nonempty list of distinct supported operations, or use `{ mcp: false }` alone to omit the collection. For an action, set `mcp: false` in its declaration. Keep action names distinct from generated tool names. Invalid selections or duplicate tool names can prevent startup with MCP enabled.

To disable the entire endpoint, set `FINE_MCP_ENABLED=false` and restart. Tool selection and this setting leave HTTP routes, [application descriptions and OpenAPI](?page=openapi) intact. Test access to the underlying routes separately.

## Supply tool arguments

Use the input schema returned by discovery. Send fields directly in the arguments object, without a `data` wrapper.

| Operation | Arguments |
| --- | --- |
| `list` | Optional `filter` and `page` objects, a `sort` string and arrays of `fields` and `include` names. |
| `get` | Record `id` and optional `fields` and `include` arrays. |
| `create`, `update` | Writable fields. Add `id` for update. |
| `delete` | Record `id`. |
| Action | The declared input fields. Supply strings for GET actions. |

For a nested collection, include every parent UUID alongside the other arguments. An included relationship requires the target’s `get` tool. For example, call `bookings_list` with these arguments to select start times for up to five bookings.

```json
{"fields":["startsAt"],"sort":"startsAt","page":{"size":5}}
```

## Check the request boundary

The built-in endpoint runs before application middleware. A supplied `Origin` must exactly match the request URL’s origin. A mismatch or `Origin: null` returns `403`. This check cannot authenticate a caller.

Each call uses `app.request()` to run the registered route and its middleware within the original tenant scope. The internal request keeps the URL origin and request environment, sets JSON headers and forwards only `Authorization` and `Cookie` from the incoming headers. It bypasses the external gateway.

Serve the app directly through FineServer. Copying routes into another Hono app with `route()` makes MCP return `403` because the internal request cannot run that outer middleware. Avoid method and path rewrites on tool routes.
