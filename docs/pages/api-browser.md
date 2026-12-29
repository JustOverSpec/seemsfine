# Try the API in Scalar

Explore a schema, load your own OpenAPI document and send a request to a local Orders server from the browser.

## Choose the document

Open the [Orders reference](?page=api) for examples and **Download OpenAPI 3.1**. The [bundled Orders document](./orders.openapi.json) also opens in the [interactive browser](./api.html?example=orders). The document describes the endpoints. You still need a running server to handle requests.

The [standalone browser](./api.html) fetches `./openapi.json` beside the page on each fresh load. If there is no document there, choose **Open file** and select an OpenAPI 3.1 JSON file. The selection replaces the document locally for this visit. You can also supply the missing file on the server and choose **Retry openapi.json**.

To generate your own copy from the numbered Orders example, run this at the repository root after [installing the framework](?page=start). Choose a new output filename if you already have a file there.

```bash
bun examples/08-openapi.ts > orders-local.json
```

Open `orders-local.json` in Scalar. Search for `orders` and inspect `POST /orders`. Compare writable fields to the response. The server supplies IDs and timestamps. For a different schema, [generate a document](?page=openapi) from your own registrations.

## Serve the browser and API together

Use `order.ts` from [Build the Orders API](?page=orders). Stop any server on port 3000. Build the documentation from the repository root. The parentheses keep the next command in that directory.

```bash
(cd docs && bun install --frozen-lockfile && bun run build)
```

> **Serve only the built directory.** Serving the project root could expose source files, configuration and data. Keep this development server on loopback and use dummy records.

Save `browser.ts` beside `order.ts`. Register the API before the static file handler. In Solo, the built-in `GET /openapi.json` supplies the live document at the same origin as the browser.

```ts browser.ts
import { serveStatic } from 'hono/bun'

import { Collection, FineServer } from 'seemsfine'

import { Order } from './order.ts'

const app = new FineServer()

app.register(new Collection({ name: 'orders', schema: Order }))
app.use('/*', serveStatic({ root: './docs/dist' }))
await app.open()

export default app
```

```bash
FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=:memory: bun browser.ts
```

Visit `http://127.0.0.1:3000/api.html`. Confirm the document lists `GET /orders`. If it fails to load, open `http://127.0.0.1:3000/openapi.json` and confirm you see JSON. A missing `api.html` usually means the build or working directory is wrong.

## Send and verify a request

> **Send makes a real HTTP request.** Check the populated URL, method, headers and body before sending. A file can name a remote server. Never send credentials to an untrusted target.

1. Select `GET /orders`, choose **Test Request** and confirm the target is `http://127.0.0.1:3000/orders`. Choose **Send**. Look for `200` and an empty `data` array.
2. Open `POST /orders` and replace its JSON body with the example below. Send it once. Expect `201`.
3. Repeat the GET. You should see the saved order with quantity `1`. Repeating the POST returns `409` because `B-1` is taken.

```json
{"name":"Brochures","reference":"B-1","total":30}
```

## Use another server

For a relative server such as `/`, choose **Base URL**, enter the API address and choose **Apply**. Clear the setting to use this site again. Absolute server URLs keep their own addresses. For a templated Multi URL, set the tenant variable to a registered label and inspect the resulting host.

A different scheme, hostname or port creates a different origin. Configure the target to allow the exact browser origin through CORS, including any preflight method and headers. For built-in handlers that run before application middleware, apply the policy at the gateway. CORS controls browser access to responses. It cannot authorize callers. When in doubt, use the same-origin example above or compare with [curl](?page=orders).
