# Start here

For your own project, [create a standalone Solo or Multi app](?page=starters) with the full salon booking API. To learn how the pieces fit together, follow this tutorial in a framework checkout. You’ll run Hello World, then build an Orders API from a Zod model.

## Is SeemsFine a fit?

Use SeemsFine when several clients need to agree on the same records. A print shop’s website can create an order, the workshop can update it and a test can check the result through the same HTTP routes. You decide what makes an order valid. The framework handles the standard routes, field selection and storage for each registered collection.

SeemsFine is in development. This guide covers the [integrated revision and public API](?page=packages). It runs on Bun with SQLite. Start in Solo for one owner. Choose [Multi](?page=multi) when each customer needs a separate data scope selected by hostname.

> **Keep the examples local.** Anyone who can reach the generated routes can read and change records. Actions, [MCP tools](?page=mcp), the OpenAPI document and Multi management endpoints are public too. You own authentication, authorization, password hashing, sessions and CSRF protection. Read [Before you deploy](?page=deployment) before exposing a listener.

## Install from a clean checkout

Use a shell with Git, Bun and curl. The examples use Bash syntax and were checked with Bun 1.4.3 and curl 8.5.0. Bun supplies SQLite. You can clone the public repository over HTTPS without GitHub credentials.

From a directory where you can create a new checkout, run the following commands. If you already have one, start with `cd seemsfine` from its parent.

```bash
git clone https://github.com/JustOverSpec/seemsfine.git
cd seemsfine
bun --version
bun install --frozen-lockfile
```

Leave the development dependencies installed. They include the logging backends. Files inside the checkout can import `seemsfine` through its own package exports. No separate publish or link step is required.

## Run Hello World

Use the repository root for both terminals. Start with no local `FINE_*` overrides or `.env` file. The commands set the listen address to loopback and give SQLite a temporary database.

```bash
FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=:memory: bun start
```

The server can be quiet at startup. In a second terminal, ask for the root route.

```bash
curl -i http://127.0.0.1:3000/
```

Expect `200 OK`, an `X-Request-Id` header and `Hello World!`. The first terminal logs the completed request with the same ID. Stop the process with Ctrl+C before reusing port 3000. If curl cannot connect, [check the listener](?page=troubleshooting).

## Choose your next step

1. [Build the Orders API](?page=orders) from two empty files. Save an order, reject a duplicate and change the quantity.
2. [Test the API](?page=testing) in process. Prove that a failed change leaves the order intact.
3. [Keep orders across restarts](?page=persistence) and [try the API browser](?page=api-browser).
4. [Add business rules](?page=business-rules) and [link records](?page=relationships) as the shop grows.

Working with an agent? [Choose a coding skill](?page=skills) or [call a running API from the CLI](?page=cli).

Already building? Look up [HTTP operations](?page=http), [queries](?page=queries), [environment variables](?page=configuration) or [package exports](?page=packages). For the bigger picture, follow [a request through the server](?page=lifecycle) or check the [glossary](?page=glossary).

## Find a runnable example

Open the numbered files under `examples/` in the checkout. Each one demonstrates a single part of the framework.

| File | What to look for |
| --- | --- |
| `01-hello-world.ts` | A Hono route on `FineServer` and the default export Bun serves |
| `02-error-handling.ts` | A custom `POST /users` that calls `parseJson` |
| `03-request-context.ts` | Request IDs and elapsed time on `GET /orders/:id` |
| `04-deployment-modes.ts` | Two tenants registered through in-process requests in Multi |
| `05-database-connectivity.ts` | A connection check at `GET /db` |
| `06-data-models.ts` | Parsing an order and preserving spaces in its reference |
| `07-model-persistence.ts` | Creating and patching an order in memory before serving requests |
| `08-openapi.ts` | Writing an OpenAPI document to standard output without opening SQLite |
| `09-actions.ts` | Checking one salon chair’s availability with a registered [action](?page=actions) |
| `salon/app.ts` | Booking a stylist, rejecting conflicts and canceling appointments in the [full salon example](?page=skills) |
