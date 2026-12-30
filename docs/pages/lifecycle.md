# How a request reaches SQLite

A print order crosses two boundaries. The server checks the application before it accepts work, then checks each request against the current owner and stored data.

## What happens once

Calling `new FineServer()` wires the built-in handlers. `app.register(orders)` puts the standard routes at that position in Hono’s route order. The collection has already built one controller instance that all its requests share.

![Opening the server loads settings, logging and storage, validates links, installs constraints and prepares enabled OpenAPI and MCP services before publishing the connection.](./diagrams/startup.svg)

That order matters. A client cannot slip an order into storage before the unique reference rule exists. Broken links or a schema that cannot be documented can stop startup. A failed opening releases a server-owned connection. It does not roll back every earlier change to a database.

Both [OpenAPI](?page=openapi) and [MCP](?page=mcp) use a snapshot of the registered collections and actions. Disabling just one still leaves the other using that snapshot at startup.

An offline [description](?page=openapi) resolves declarations without opening SQLite. It can catch an invalid relationship, but it cannot tell you whether two existing orders already share the same reference.

## What happens on each request

Consider `PATCH /orders/123` with a quantity change, using `123` as shorthand for the order ID.

![An unready server returns 503. Otherwise a PATCH follows the owner and route checks, reads and updates the stored record and returns visible data.](./diagrams/request.svg)

A handler can end the request before later middleware runs. That is why application middleware cannot protect earlier built-in handlers. The [request context](?page=middleware) carries the timer, ID, current connection accessor and, in Multi, the resolved tenant. Storing those values on the shared controller could mix concurrent requests.

## Why a patch reads first

The route parses JSON and passes the submitted value to the controller. The base controller checks the owner and ancestors, reads the current record, checks writable keys and applies any custom input schema. It merges the change with the previous fields and managed values before validating the whole model.

A rule can now compare the new quantity to an unchanged limit. Only submitted top-level fields and the updated timestamp are written back. This keeps omitted defaults from resetting prior edits. It also means that replacing a nested object can remove its old keys.

SQLite compares the stored record with the original snapshot at write time. If another operation changed the record during validation, the update can return `409`. This protects that update. It does not make an entire custom workflow atomic.

## Why reads and writes return different views

A controller returns model records. The registered route selects visible fields before responding. A GET can narrow them further or request [related records](?page=relationships). A custom route that calls the controller directly has to choose its own output.

For inclusion, the server batches lookups by target collection and dispatches each distinct target through its GET route. That lets the target’s middleware and controller participate. A single artist on ten orders can be read once and appear ten times, ready for each order’s UI.

## What survives shutdown

A server can finish opening even while another task requests shutdown. Closing retires that opening and prevents its connection from being published again. New requests see `503` until the server is ready. An older handler cannot switch to a new connection through `c.var.getDatastore()`.

Drain requests first. [Closing the server](?page=server) waits for startup and connection cleanup, not for unfinished handlers. The logger and frozen configuration survive. File-backed data can survive the process too. An in-memory database lasts only as long as its connection.
