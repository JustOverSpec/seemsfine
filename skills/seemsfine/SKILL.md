---
name: seemsfine
description: Build or change a SeemsFine backend in Bun. Use registered collections for persisted resources and SQLite CRUD, controllers for record rules and actions for workflows. Covers startup, MCP and OpenAPI.
---

# Compose a SeemsFine app

Start with **one registered collection per stored resource**, including when the app requires file-backed SQLite. Import `FineServer` and `Collection` from `seemsfine`. Extend `Resource` from `seemsfine/models` and use `app.register()`. Map the app's database path setting to `FINE_SQLITE_PATH` before initialization. SeemsFine creates the schema and manages storage.

- Declare uniqueness and relationships on models and collections. Enforce other record rules in controller overrides before calling `super`. Forward parent IDs.
- Use generated CRUD for ordinary reads and writes. Seed through `app.request()` on those same routes.
- Use `app.action()` for aggregates and workflows. Pass the request context to scoped collection controllers, traverse all relevant pages and return only safe fields.
- Only introduce SQL, a second connection, handwritten CRUD routes or actions wrapping CRUD if you can identify a concrete gap in these capabilities. Raw routes stay outside generated descriptions, OpenAPI and application MCP.

For missing details, call the developer MCP `get` tool directly by topic. Use `initialization` for public exports and startup, or choose `collections`, `controllers`, `actions`, `persistence`, `errors` or `openapi`. Request `section: "example"` for runnable code. Skip known details. Without MCP, use the installed package's `docs/pages/` and `mcp/examples/` before inspecting internals.

Check for `seemsfine`, the selected logging peer (default `@logtape/logtape`) and `zod` when imported directly. Configure the environment before describing or opening the app. Register middleware before the routes it covers.

## Choose action inputs and outputs

GET supplies decoded strings. Other action methods take a JSON object. Return the plain result. The framework validates it and adds `data`. Invalid output yields 500 after the handler runs, so check business rules before writing. Side effects survive output failure.

Application MCP offers actions by default. Describe the input object so agents know when to call the tool. Set `mcp: false` to exclude it while keeping the HTTP route.

## Inspect and run

- After registration, `const snapshot = await app.describe()` checks declarations and exposes collection and action schemas without opening storage. Confirm the snapshot lists each intended collection and workflow. Generate OpenAPI from it. Compare paths and visible outputs with actual requests. Keep defaults pure and examples safe to publish.
- For a running Bun service, export the opened app as default and close it at shutdown. Only one server can be active per process. Read live `config`, `log` and `datastore` imports from `seemsfine/services` after opening. Close any caller-supplied datastore yourself.
- Bind local listeners with `FINE_SERVER_LISTEN_IP=127.0.0.1`. OpenAPI and MCP are enabled by default, even without a client. Set `FINE_MCP_ENABLED=false` for local HTTP-only work without MCP. Treat every reachable route as public. Protect all hosts externally before exposure.

If available, use `seemsfine-collections` for record rules and controllers, `seemsfine-tenancy` for host routing and ownership, or `seemsfine-testing` for repeatable Bun request tests.
