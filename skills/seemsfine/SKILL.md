---
name: seemsfine
description: Start or compose a SeemsFine app in Bun, choose collections or actions, expose an action as an MCP tool, manage FineServer startup and shutdown, or inspect metadata and OpenAPI.
---

# Compose a SeemsFine app

Check the Bun project's installed dependencies for `seemsfine`, the logging peer selected by `FINE_SERVER_LOG_LIBRARY` (default `@logtape/logtape`), and `zod` when importing it directly.

Find the app's FineServer or create one. Set environment options before describing or opening it. Register application middleware before the routes it covers. Choose the route by what callers need.

- For stored records with standard create, read, update and list operations, use `app.register(new Collection({ name, schema }))` with a Zod schema extending `Resource` from `seemsfine/models`.
- For a named operation with its own input and result, use `app.action()`. Raw Hono routes stay outside the generated API description.

## Try an action locally

Run this TypeScript with Bun in Solo mode (`FINE_DEPLOYMENT_MODE=SOLO`, `FINE_SQLITE_PATH=:memory:`). No listener is needed.

```ts
import { z } from 'zod'

import { FineServer } from 'seemsfine'

const app = new FineServer()

app.action({
  name: 'count_words',
  method: 'GET',
  path: '/word-count',
  input: z.object({
    text: z.string().regex(/\S/),
  }).describe('Count whitespace-separated words in a passage.'),
  output: z.object({
    count: z.number().int(),
  }),
  handler: (_c, { text }) => ({ count: text.trim().split(/\s+/).length }),
})

await app.open()

try {
  const response = await app.request('/word-count?text=two%20words')

  console.log(response.status, await response.json())
} finally {
  await app.close()
}
```

Expect 200 and `{"data":{"count":2}}`. Omit `text` and expect 422. GET supplies decoded strings. Other action methods take a JSON object. Return the plain result. The framework validates it and adds `data`. Invalid output yields 500 after the handler runs, so check business rules before writing. Side effects survive output failure.

By default, MCP offers the action as `count_words`. Use `.describe()` on the input object to tell agents when to call it. Set `mcp: false` in `app.action()` to omit the tool while keeping `GET /word-count`.

## Inspect and run

- After registration, `const snapshot = await app.describe()` checks declarations and exposes collection and action schemas without opening storage. Import `createOpenApi` from `seemsfine/web` and call `createOpenApi(snapshot, { title: 'Notes', version: '1.0.0' })`. Compare paths and visible outputs with actual requests. Keep defaults pure and examples safe to publish.
- For a running Bun service, export the opened app as default and close it at shutdown. Only one server can be active per process. Read live `config`, `log` and `datastore` imports from `seemsfine/services` after opening. Close any caller-supplied datastore yourself.
- Bind local listeners with `FINE_SERVER_LISTEN_IP=127.0.0.1`. OpenAPI and MCP are enabled by default, even without a client. Set `FINE_MCP_ENABLED=false` for local HTTP-only work without MCP. Treat every reachable route as public. Protect all hosts externally before exposure.

If available, use `seemsfine-collections` for record rules and controllers, `seemsfine-tenancy` for host routing and ownership, or `seemsfine-testing` for repeatable Bun request tests.
