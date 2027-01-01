# Create a standalone app

Start with the salon booking API, SQLite storage and isolated tests. Both modes include stylists, services, bookings and an availability action. Choose Solo for one salon or Multi for several salons with separate records on different hostnames.

## Generate the project

Use Bun and a new destination. `bun install` uses Git to fetch the revision pinned in `package.json` from the public `JustOverSpec/seemsfine` repository over HTTPS. No GitHub credentials are required.

If you have a [framework checkout](?page=start#install-from-a-clean-checkout), run these commands from its root. Choose a destination outside the checkout. For Multi, use `bun run new ../salon --multi` instead.

```bash
bun run new ../salon
cd ../salon
```

Alternatively, with the [SeemsFine CLI](?page=cli) and Bun on your path, run the following from the directory where you want the app. For Multi, use `seemsfine new salon --multi` instead.

```bash
seemsfine new salon
cd salon
```

The CLI bundles the generator and salon files, so generation works offline without a checkout. Use a UTF-8 path. Both generators print JSON with the destination `path`, selected `mode` and next `steps`. They reject an existing destination.

## Install and check the app

From the new app directory, install dependencies and check types, formatting, lint rules and tests.

```bash
bun install
bun run check
```

For an existing app, change the repository path in the `seemsfine` dependency to `JustOverSpec/seemsfine` in `package.json`, keep the `.git/#<commit>` suffix and run `bun install` to refresh `bun.lock`.

Commit the resulting `bun.lock`. The generator already copied `.env.example` to `.env`. After cloning a generated app, copy it yourself if `.env` is missing.

> **Keep the listener on loopback.** Leave `FINE_SERVER_LISTEN_IP=127.0.0.1` in place. Anyone who can reach the app can use its public routes and tools. Review [access controls](?page=deployment) before exposing it.

## Register a tenant in Multi

Skip this step for Solo. In Multi, register Blue once per database. Both commands call the local management routes through `app.request()` without a listener. They bypass network access controls, including any gateway or reverse proxy.

```bash
bun run tenant:create "Blue" blue.seemsfine.localhost
bun run tenant:list
```

Look for Blue in `data` on a fresh database. The list returns the first page of up to 20 enabled tenants. Use the [management API](?page=tenants) for other pages. If you changed `FINE_DEPLOYMENT_DOMAIN`, adjust the hostnames throughout this example.

## Create and list a stylist

Run `bun start` in the app directory. For automatic restarts during development, use `bun run dev`. In another terminal, follow the example for your mode.

**Solo** serves one owner directly on the loopback address.

```bash
curl --json '{"name":"Alex"}' http://127.0.0.1:3000/stylists
curl http://127.0.0.1:3000/stylists
```

**Multi** uses Blue’s hostname to select its data. The `--resolve` option sends both requests to loopback while preserving the hostname.

```bash
curl --resolve blue.seemsfine.localhost:3000:127.0.0.1 \
  --json '{"name":"Alex"}' http://blue.seemsfine.localhost:3000/stylists
curl --resolve blue.seemsfine.localhost:3000:127.0.0.1 \
  http://blue.seemsfine.localhost:3000/stylists
```

Expect Alex in the list’s `data` array. Follow the generated README to create a service, check Alex’s availability and book an appointment on the same host. Stop the server with Ctrl+C. The default SQLite database under `.runtime/` keeps the record across restarts.

## Add a booking screen to Solo

Neither starter includes Studio by default. You can add the React 19 and TypeScript booking screen to a new or existing generated Solo salon. The CLI expects the original `src/app.ts` and `src/actions/availability.ts` paths and an explicit `FINE_DEPLOYMENT_MODE=SOLO` in the app’s `.env`.

Start the API with `bun run dev`. In another terminal at the app root, use the [CLI](?page=cli), Bun and Node 24.

```bash
seemsfine studio .
cd studio
bun install
bun run dev
```

`seemsfine studio <app>` creates only the app’s `studio/` directory offline. It refuses an existing file, directory or symlink at that path. Its JSON output points to the guide and lists the next steps. Only the separate install step may need network access.

Open the URL Vite prints. Keep both servers on loopback. Follow the project guide in `studio/README.md` to create a stylist and service, check availability, book and cancel. Reload after adding records. Agents can find the guide through `studio/AGENTS.md`.

## Inspect and extend the app

Run these commands from the app directory. Both print JSON without starting a listener or opening storage, even with `FINE_OPENAPI_ENABLED=false`.

```bash
bun run describe
bun run openapi
```

Use `describe` to inspect registrations and `openapi` to export the [OpenAPI document](?page=openapi). Redirect stdout to a file outside the app to keep the JSON. These scripts and the tenant commands report failures on stderr and exit with status 1.

Start with the registrations in `src/app.ts`. See how `src/collections/bookings.ts` links a booking to a stylist and a service. The model in `src/models/booking.ts` prevents double bookings, and `src/actions/availability.ts` checks a slot without reserving it. Add a [collection](?page=collections) for another record type or an [action](?page=actions) for a named operation. Run `bun test` for the isolated in-memory tests in `tests/`. To run the live API from an agent, check the [MCP tool settings](?page=mcp).
