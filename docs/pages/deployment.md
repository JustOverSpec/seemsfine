# Before you deploy or upgrade

Decide who can reach each route, verify the database you’re about to use and check that old clients still work. SeemsFine is in development.

## Protect every host before opening access

> **Assume every built-in endpoint is public.** Anyone who can connect can inspect the published schemas, use the registered operations and manage Multi registrations on their respective hosts. SeemsFine supplies no account system, authentication, authorization, password hashing, sessions or CSRF protection.

1. Bind to a private interface or loopback with `FINE_SERVER_LISTEN_IP`. The default `0.0.0.0` listens on all IPv4 interfaces. Prevent clients from connecting directly around your gateway.
2. At a trusted gateway, terminate TLS, validate allowed hostnames, authenticate the caller and authorize the host, method, path and data they can access. Pass the intended hostname to the server. Never let an arbitrary client header decide a user’s access.
3. Restrict `deployment` and `docs` hosts separately in Multi. Protect both `/tenants` on the deployment host and `/tenant` on every tenant host. If you use browser cookies, supply session and CSRF protection.
4. Protect [MCP](?page=mcp) at `/mcp` or disable it with `FINE_MCP_ENABLED=false`. Internal tool calls bypass gateway rules on the target URL. Authorize each operation before allowing its data or side effects.
5. Review [relationship expansion](?page=relationships). Internal reads do not return through your gateway. A caller allowed to read orders may also request included artists. Restrict available links and enforce the relevant rules inside the application too.

Application `app.use()` middleware runs after the built-in document, MCP and tenant handlers. It can guard later application routes. It cannot be your only access control. A [tenant hostname](?page=isolation) selects the data owner. It provides no evidence of identity.

## Review what leaves the server

Inspect [OpenAPI](?page=openapi) inputs, examples and dynamic defaults for sensitive data. Disable the built-in document with `FINE_OPENAPI_ENABLED=false` if it should stay private. This leaves MCP, collection, action and management routes active.

Registered collection responses filter only top-level fields. A top-level `password` is omitted from output but can still be accepted and stored as supplied. Never submit plaintext credentials to a collection. Omit whole private objects, select the output of custom handlers explicitly and restrict [log access](?page=logging). Exceptions and paths can contain sensitive information.

## Check the data before upgrading

Back up the [SQLite database](?page=persistence) and test the new application on a separate restored copy. Starting the server installs constraints. A changed unique key or relationship can reject existing data, and adding a field to a schema does not automatically rewrite every old record.

| If the older app used | What to change and verify |
| --- | --- |
| `new FineServer({ openApi: false })` | Replace the constructor option with `FINE_OPENAPI_ENABLED=false`. Review the independent MCP default before restarting. |
| Server or registration access callbacks | Move enforcement to the trusted boundary. Confirm unauthorized requests fail before reaching SeemsFine. The old callbacks no longer run. |
| `resolveDomain` or `c.var.domain` | Use `c.var.tenant` and migrate registrations into deployment storage with the original owner UUIDs. POST generates a fresh ID. Migrate non-UUID owner keys and their records together. |
| `getConfig()`, `getLogger()` or a shared `getDatastore()` | Import live `config`, `log` and `datastore` from `seemsfine/services`. Read after initialization. In handlers, `c.var.getDatastore()` binds access to the current opening. |
| Coercion, trimming or transforms in declarations | Remove them from model and controller inputs. Send the correct types. Check `await app.describe()` on the new registrations. |
| Unconditional DELETE | Set `deletable: true` only where intended. Check dependent collections before choosing a cascade. |
| A custom datastore | Check the [adapter contract](?page=datastores), including scoped batch reads, legacy enabled values, concurrent updates, relationship enforcement and tenant deletion. |

## Verify before switching traffic

Use a staging copy and disposable records. Check all of the following before switching traffic.

- An anonymous client cannot access data, tools, documentation or management. Direct connections around the gateway fail.
- A signed-in user for one tenant cannot switch to another tenant’s host. Test included data and custom endpoints too.
- Run the [Orders tests](?page=testing) or their application equivalent. Check that a rejected write leaves the original record intact.
- Confirm the [effective settings](?page=configuration), writable persistent path, logging backend and backup restore. Reopen the service and read back a known ID.
- Stop accepting new requests and drain active work before closing the old server. Keep the previous application and its consistent backup together until you have verified the replacement.
