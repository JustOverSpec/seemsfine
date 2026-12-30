# Run the Multi stylists API

To run `bun install`, you need Bun and Git with read access to `sp4rks/seemsfine` over HTTPS. Bun fetches the revision pinned in `package.json`. Commit the resulting `bun.lock`.

The generator copies `.env.example` to `.env`. Run `cp .env.example .env` only if you just cloned the app and `.env` is missing. **Keep `FINE_SERVER_LISTEN_IP=127.0.0.1`** because the app has no authentication.

## Register Blue locally

Run these commands from the app root. Register Blue only once per database. If Blue already exists, skip `tenant:create`.

```sh
bun install
bun run tenant:create "Blue" blue.seemsfine.localhost
bun run tenant:list
```

Both tenant commands use `app.request()` to call `/tenants` on the configured deployment host (default `deployment.seemsfine.localhost`). They access local SQLite without a listener or remote network request. **These calls bypass reverse proxies, gateways and network access controls.**

Both commands preserve API validation and print one JSON response with the result in `data`. The list shows the first page of up to 20 enabled tenants with `meta.pagination` and `links`. On a fresh database, look for Blue in `data`. Failures exit with status 1 and write only to stderr. API errors retain the `errors` envelope.

## Create and list Blue’s stylists

Run `bun start` or use `bun run dev` during development. SQLite keeps data under `.runtime/` across restarts.

In another terminal, use Blue’s hostname to select its records. If you change `FINE_DEPLOYMENT_DOMAIN` in `.env`, use that domain for registration and requests. The `--resolve` options send requests to loopback while preserving the hostname.

```sh
curl --resolve blue.seemsfine.localhost:3000:127.0.0.1 \
  --json '{"name":"Alex"}' http://blue.seemsfine.localhost:3000/stylists
curl --resolve blue.seemsfine.localhost:3000:127.0.0.1 \
  http://blue.seemsfine.localhost:3000/stylists
```

The final response lists Alex in Blue’s `data` array.

## Discover the API

From the app root, print the application description or the OpenAPI document.

```sh
bun run describe
bun run openapi
```

Both commands work offline without starting the server or opening storage, even with `FINE_OPENAPI_ENABLED=false`. To save the JSON, redirect stdout to a file outside the project. Failures go to stderr and exit with status 1.

OpenAPI and MCP are enabled by default. Read the [OpenAPI document](http://docs.seemsfine.localhost:3000/openapi.json) on the documentation host or connect an HTTP MCP client to `http://blue.seemsfine.localhost:3000/mcp`. To disable either, set `FINE_OPENAPI_ENABLED=false` or `FINE_MCP_ENABLED=false` in `.env` and restart.

## Develop and check

Start with `src/collections/stylists.ts` and its registration in `src/app.ts`. Run `bun test` for isolated in-memory tests. Use `bun run typecheck` and `bun run lint` for individual checks, `bun run format` to format files and `bun run check` for the full check.
