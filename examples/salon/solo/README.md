# Run the Solo salon API

`bun install` uses Git to fetch the revision pinned in `package.json` from the public `JustOverSpec/seemsfine` repository over HTTPS. No GitHub credentials are required. Commit the resulting `bun.lock`.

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

## Book an appointment

Create a service on the same host. Copy Alex’s `data.id` and the service’s `data.id` into the two variables below.

```sh
curl --json '{"name":"Cut"}' http://127.0.0.1:3000/services
stylist='REPLACE_WITH_STYLIST_ID'
service='REPLACE_WITH_SERVICE_ID'
slot='2030-01-07T10:00:00Z'
curl "http://127.0.0.1:3000/availability?stylistId=$stylist&startsAt=$slot"
curl \
  --json "{\"stylistId\":\"$stylist\",\"serviceId\":\"$service\",\"startsAt\":\"$slot\"}" \
  http://127.0.0.1:3000/bookings
```

Appointments last one hour and start on the hour in UTC. Run the availability request again to see `available: false`. A second booking for Alex at that time returns `409`. To free the slot, send `PATCH /bookings/{id}` with `{"status":"cancelled"}` using the booking’s `data.id`.

## Discover the API

From the app root, print the application description or the OpenAPI document.

```sh
bun run describe
bun run openapi
```

Both commands work offline without starting the server or opening storage, even with `FINE_OPENAPI_ENABLED=false`. To save the JSON, redirect stdout to a file outside the project. Failures go to stderr and exit with status 1.

OpenAPI and MCP are enabled by default. Read the [OpenAPI document](http://127.0.0.1:3000/openapi.json) or connect an HTTP MCP client to `http://127.0.0.1:3000/mcp`. To disable either, set `FINE_OPENAPI_ENABLED=false` or `FINE_MCP_ENABLED=false` in `.env` and restart.

## Develop and check

Start with `src/app.ts` to see how the collections and availability action fit together. See `src/models/booking.ts` for slot constraints and `src/controllers/booking.ts` for allowed changes and private fields. Run `bun test` for isolated in-memory tests. Use `bun run typecheck` and `bun run lint` for individual checks, `bun run format` to format files and `bun run check` for the full check.
