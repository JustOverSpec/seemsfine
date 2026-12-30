# Call an API with the CLI

Discover a running server’s operations and call them by ID. The `seemsfine` CLI reads OpenAPI and sends HTTP requests. Remote commands need no Bun installation, application source or MCP endpoint.

## Build the binary

With a Rust toolchain that supports the 2024 edition, run these commands from the [framework checkout](?page=start#install-from-a-clean-checkout). The second command makes the binary available in this shell.

```bash
cargo build --locked --release --manifest-path cli/Cargo.toml
export PATH="$PWD/cli/target/release:$PATH"
```

Use `seemsfine --help` to see the commands. To [generate a local app](?page=starters), `seemsfine new` also needs Bun. For a generated Solo salon, use `seemsfine studio <app>` to [add the optional booking screen](?page=starters#add-a-booking-screen-to-solo).

## Start the single-chair example

In a second terminal at the repository root with dependencies installed and port 3000 free, run the following command. The example stores bookings in memory and exposes one [availability action](?page=actions).

```bash
FINE_DEPLOYMENT_MODE=SOLO FINE_SERVER_LISTEN_IP=127.0.0.1 bun examples/09-actions.ts
```

The example has one chair. The [full salon example](?page=skills) has separate stylists and services and requires different inputs.

## Find an operation

Back in the first terminal, use the server’s origin on every command. Leave off `/openapi.json`.

```bash
origin=http://127.0.0.1:3000
seemsfine connect "$origin"
seemsfine inspect "$origin"
seemsfine inspect "$origin" bookings_create
```

`connect` reports whether the document was fetched or unchanged. `inspect` lists exact operation IDs, HTTP methods and target URLs. Supply an ID to see its parameters, request body and responses. Use `seemsfine inspect "$origin" --json` for the full document.

## Check a slot and book it

These calls make real requests. Use the fresh local example so the write affects only disposable data.

```bash
seemsfine call "$origin" find_availability --query startsAt=2030-01-07T10:00:00Z
seemsfine call "$origin" bookings_create --body '{"startsAt":"2030-01-07T10:00:00Z"}'
seemsfine call "$origin" find_availability --query startsAt=2030-01-07T10:00:00Z
seemsfine call "$origin" bookings_list --query fields=startsAt --query 'page[size]=1'
```

Expect `data.available` to change from `true` to `false`. To read the saved record, replace `BOOKING_ID` with the `data.id` from the create response.

```bash
seemsfine call "$origin" bookings_read --path id=BOOKING_ID
```

Repeat `--path` for nested IDs and `--query` for each query parameter. Pass literal values and let the CLI encode them. Supply one JSON object for `--body`. Successful calls print JSON to stdout or nothing for `204`. Failures exit nonzero and write diagnostics to stderr.

Stop the example with Ctrl+C to discard the bookings.

## Choose a Multi host

For [Multi](?page=tenants), give every remote command the **documentation origin**, such as `https://docs.example.com`. Check the operation’s host with `inspect` before calling it.

| Operation | Flag for `call` | Target in this example |
| --- | --- | --- |
| Collection, action or Blue’s own registration at `/tenant` | `--tenant blue` | `blue.example.com` |
| List or create registrations at `/tenants` | `--deployment` | `deployment.example.com` |

Use one lowercase tenant label. The flags are mutually exclusive. Solo calls use neither flag.

## Troubleshoot discovery

Each remote command checks the [OpenAPI document](?page=openapi) at the supplied origin. The CLI caches metadata per origin and revalidates a cached ETag. It stops on redirects or failed discovery. Check the origin, server access and `FINE_OPENAPI_ENABLED` before retrying. If a write loses its response, check the saved state before repeating it.
