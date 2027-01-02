---
name: seemsfine-testing
description: Test SeemsFine routes with Bun and app.request(), isolate databases and deployment settings, verify HTTP errors, test MCP discovery and tool calls, and check stored state after failed writes.
---

# Test through the application

If you need implementation details, use the SeemsFine developer MCP `get` tool directly for `testing`, `errors` or `tenancy`. Request `section: "example"` for runnable code. Skip lookups for known details. Without MCP, use `docs/pages/testing.md` and `mcp/examples/crud.ts` in the installed `seemsfine` package before inspecting framework internals.

Use the app's normal registrations and give each test fresh storage, including Multi tenant registrations. Run tests serially because only one server can be active per process. In a generated app, call `await setup()` from `tests/setup.ts` once per test. It reuses the app, opens a fresh in-memory database and closes the app after each test.

For your own setup, set `FINE_SQLITE_PATH=:memory:` before startup for server-owned storage. Await `app.close()` after every test, even on failure. If you inject a datastore, supply an isolated connection per test and close it yourself after `app.close()`.

## Verify a failed write

Exercise registered routes with `app.request()`. Assert the HTTP status and JSON body. After a rejected PATCH, read the record again and check that the original values remain.

After a rejected create, list by a distinguishing value and check for unexpected rows. After a conflict, read every affected record. Include disabled records explicitly if needed. A 500 from action output validation can follow a successful write.

## Check MCP tools locally (optional)

Use a fresh process with `FINE_MCP_ENABLED=true`. Limit operations at registration. Route the MCP client's HTTP requests through `app.request()` to `/mcp`. Check that `tools/list` includes selected operations and excludes others. Call a selected tool and verify `isError`, `structuredContent.data` and field visibility against HTTP.

## Separate settings and owners

Run Solo and Multi test files in separate Bun processes with their own environment settings. Configuration freezes on first initialization, even through offline `app.describe()`. Closing the server leaves it frozen.

For Multi set `FINE_DEPLOYMENT_MODE=MULTI` and `FINE_DEPLOYMENT_DOMAIN=example.com`. POST JSON such as `{"name":"East","domain":"east.example.com"}` to `http://deployment.example.com/tenants`. Register a second host too. Use absolute tenant URLs for application requests. Prove both hosts work before asserting that the other tenant gets 404 for a known ID. Re-read on the original host to confirm ownership.
