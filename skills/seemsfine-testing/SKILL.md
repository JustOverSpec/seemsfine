---
name: seemsfine-testing
description: Test SeemsFine routes with Bun and app.request(), isolate databases and deployment settings, verify HTTP errors, test MCP discovery and tool calls, and check stored state after failed writes.
---

# Test through the application

Use the app's normal registrations and give each test fresh storage, including Multi tenant registrations. Run tests serially because only one server can be active per process. In a generated app, call `await setup()` from `tests/setup.ts` once per test. It reuses the app, opens a fresh in-memory database and closes the app after each test.

For your own setup, set `FINE_SQLITE_PATH=:memory:` before startup for server-owned storage. Await `app.close()` after every test, even on failure. If you inject a datastore, supply an isolated connection per test and close it yourself after `app.close()`.

## Verify a failed write

For a standalone example, save this test as `rename.test.ts` and run `FINE_DEPLOYMENT_MODE=SOLO FINE_SQLITE_PATH=:memory: FINE_MCP_ENABLED=false bun test ./rename.test.ts`. Replace the sample registration with the application's own setup when testing its routes.

```ts
import { expect, test } from 'bun:test'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'

test('a rejected rename keeps the original project', async () => {
  const app = new FineServer()
  const headers = { 'Content-Type': 'application/json' }

  app.register(new Collection({ name: 'projects', schema: NamedResource }))
  await app.open()

  try {
    const created = await app.request('/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Atlas' }),
    })

    expect(created.status).toBe(201)

    const { data } = z.object({
      data: NamedResource.pick({ id: true }),
    }).parse(await created.json())
    const path = `/projects/${data.id}`
    const rejected = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: '' }),
    })

    expect(rejected.status).toBe(422)
    expect(await rejected.json()).toMatchObject({ errors: [{ status: 422 }] })

    const read = await app.request(path)

    expect(read.status).toBe(200)
    expect(await read.json()).toMatchObject({ data: { id: data.id, name: 'Atlas' } })
  } finally {
    await app.close()
  }
})
```

After a rejected create, list by a distinguishing value and check for unexpected rows. After a conflict, read every affected record. Include disabled records explicitly if needed. A 500 from action output validation can follow a successful write.

## Check MCP tools locally (optional)

Run the same in-memory Solo test in a fresh process with `FINE_MCP_ENABLED=true`. Pass `{ mcpOperations: ['get'] }` as the second argument to `app.register()`. After the final read, use an MCP client with its HTTP requests routed through `app.request()` to `/mcp` on this test app.

1. Check that `tools/list` includes `projects_get` and excludes `projects_update`.
2. Send `tools/call` with `{ name: 'projects_get', arguments: { id: data.id } }`. Expect `isError` to be false and `structuredContent.data` to contain the same ID and the original name `Atlas`.

## Separate settings and owners

Run Solo and Multi test files in separate Bun processes with their own environment settings. Configuration freezes on first initialization, even through offline `app.describe()`. Closing the server leaves it frozen.

For Multi set `FINE_DEPLOYMENT_MODE=MULTI` and `FINE_DEPLOYMENT_DOMAIN=example.com`. POST JSON such as `{"name":"East","domain":"east.example.com"}` to `http://deployment.example.com/tenants`. Register a second host too. Use absolute tenant URLs for application requests. Prove both hosts work before asserting that the other tenant gets 404 for a known ID. Re-read on the original host to confirm ownership.
