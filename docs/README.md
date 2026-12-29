# SeemsFine API browser

Serve the built SPA and your OpenAPI 3.1 document from the same directory. The browser fetches `./openapi.json` on every page load. **Open file** replaces it with a local JSON file for the current visit.

## Run locally

From the repository root, install the framework dependencies to generate the [Orders example](../examples/08-openapi.ts). Skip generation if you already have a `docs/openapi.json`.

```sh
bun install --frozen-lockfile
bun examples/08-openapi.ts > docs/openapi.json
cd docs
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Vite. Search for `/orders` and select **Test Request**. The example describes an API and needs a running server to answer requests.

**Send makes a real HTTP request.** Check the target before sending credentials or changing records. Set **Base URL** to the API address for a relative server such as `/`. Absolute servers, including Multi tenant and deployment hosts, keep their own addresses. Cross-origin servers must allow the browser’s origin through CORS. Requests go directly to the server.

## Build and check

Run these commands from `docs/` with the dependencies installed.

- `bun run build` writes the static app to `dist/`. Serve its contents over HTTP alongside your own `openapi.json`. The build leaves the development document out.
- `bun run check` checks types, formatting, the production build and the browser flow against temporary loopback servers. Install Chromium with `bunx playwright install chromium` or set `CHROME_BIN` to a local Chrome executable.

The browser bundles Scalar and the Studio theme locally. The versioned Studio package in `vendor/` comes from `npm pack` of `@sparks/studiov2`.
