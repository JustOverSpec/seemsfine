# Run the Solo stylists API

To run `bun install`, you need Bun and Git with read access to `sp4rks/seemsfine` over HTTPS. Bun fetches the revision pinned in `package.json`. Commit the resulting `bun.lock`.

The generator copies `.env.example` to `.env`. Run `cp .env.example .env` only if you just cloned the app and `.env` is missing. **Keep `FINE_SERVER_LISTEN_IP=127.0.0.1`** because the app has no authentication.

Run these commands from the application root.

```sh
bun install
bun start
```

For development, use `bun run dev` in place of `bun start`. SQLite keeps data under `.runtime/` across restarts.

## Create and list stylists

Solo serves one tenant. Create a stylist in another terminal, then list the collection.

```sh
curl --json '{"name":"Alex"}' http://127.0.0.1:3000/stylists
curl http://127.0.0.1:3000/stylists
```

The second response lists Alex in `data`.

## Discover the API

From the app root, print the application description or the OpenAPI document.

```sh
bun run describe
bun run openapi
```

Both commands work offline without starting the server or opening storage, even with `FINE_OPENAPI_ENABLED=false`. To save the JSON, redirect stdout to a file outside the project. Failures go to stderr and exit with status 1.

OpenAPI and MCP are enabled by default. Read the [OpenAPI document](http://127.0.0.1:3000/openapi.json) or connect an HTTP MCP client to `http://127.0.0.1:3000/mcp`. To disable either, set `FINE_OPENAPI_ENABLED=false` or `FINE_MCP_ENABLED=false` in `.env` and restart.

## Develop and check

Start with `src/collections/stylists.ts` and its registration in `src/app.ts`. Run `bun test` for isolated in-memory tests. Use `bun run typecheck` and `bun run lint` for individual checks, `bun run format` to format files and `bun run check` for the full check.
