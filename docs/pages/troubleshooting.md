# Troubleshoot a request

Start with the HTTP status, request ID and one reproducible request. Find the first step that failed before retrying a write.

## Find the matching log

With the [Orders server](?page=orders) running locally, ask for headers as well as the body.

```bash
curl -i http://127.0.0.1:3000/orders
```

Copy `X-Request-Id` and search for `requestId` in the server output. Match the path, method, status and process `instanceId` too. A client can supply an ID. Never use the ID as proof of identity or as a secret.

The HTTP completion log is at `info`. For an exception, look for a separate warning or error. At higher log thresholds the completion entry may be missing. A request that fails the readiness check can return `503` before it has an ID. See [Logging](?page=logging) for severity and backend settings.

## The server does not start

| Symptom | Check | Recovery |
| --- | --- | --- |
| Cannot resolve `seemsfine` | The entry file is outside the package | Put it beside the root `package.json` and [install dependencies](?page=start) there. |
| Missing logging dependency | The selected optional peer was omitted | Install the [backend packages](?page=logging) for the chosen settings. |
| `Invalid configuration` | The named variable has the wrong value or case | Check [allowed values](?page=configuration), correct the environment and restart the process. |
| Port in use or curl cannot connect | Wrong address, another listener or a process that exited | Read the first terminal. Stop your previous demo or change `FINE_SERVER_LISTEN_PORT` and the URL together. |
| `Close the active FineServer` | A previous server still owns the process | Await its `close()`, including in test cleanup. |
| Startup fails after adding a collection | A path collision, invalid declaration, unresolved target or constraint conflict | Run `await app.describe()` after registration to separate declaration errors from database setup. Test the new constraints on a restored copy. |
| No startup messages | Silent startup defaults to true | Use `FINE_SERVER_SILENT_STARTUP=false` for a private diagnostic run. Check stderr for the source of each setting. |

## A request fails

| Status | Likely cause | What to try |
| --- | --- | --- |
| `400` | A malformed JSON body | Check quoting. Send a JSON object, with double quotes around keys. |
| `403` on `/mcp` | A mismatched origin or copied Hono route | Check the exact URL origin and [how the MCP endpoint is served](?page=mcp). |
| `403` on inclusion | A copied Hono route, replaced tenant or rejected target GET | Serve through `FineServer`, leave `c.var.tenant` intact and test the target directly with the same credentials. |
| `404` | Wrong method, host, path, owner, ancestor or ID | Compare the [host matrix](?page=tenants) and [operations](?page=http). DELETE needs explicit opt-in. |
| `409` | Duplicate key, stale write, dependent records or a nonempty tenant | Read the error title and current record. Resolve the conflict before retrying. A disabled record can still own a unique key. |
| `422` | Invalid input, inaccessible field or malformed selector | Check `errors[0].detail`. Send numbers as numbers, omit server fields and [check the query](?page=queries). |
| `500` | Application or storage failure | Check [action output](?page=actions) and inspect the original exception in restricted logs. The public response hides internal details. |
| `503` or process exit | Server unavailable or datastore connection failure | Check startup, shutdown, database permissions and `FINE_DATASTORE_CONNECTION_ERROR_ACTION`. Restore access before restarting. |

If a client timed out, the write may have committed. Look up the order by its unique reference before resubmitting. If another request changed it, reread the latest record and apply only the changes you still intend.

## Data looks wrong

- **An order disappeared.** Check the owner, parent URL and [database path](?page=persistence). Try a direct GET by ID. Lists normally exclude disabled records. A page beyond the last page can also be empty.
- **A field disappeared.** Check `fields`, the controller’s `omit` list and the current model. A nested Zod object may have stripped an undeclared key during a write.
- **A value changed unexpectedly.** A PATCH replaces a supplied nested value. Include the complete nested object. Keep refinements pure and check both the input schema and model.
- **A tenant still works after disabling it.** Block the hostname at the gateway. Disabling only removes its registration from default lists.

## The browser and curl disagree

If curl reports a bracket or range error, quote the URL and add `-g`. If curl succeeds but Scalar cannot send, check the final server URL, scheme, CORS preflight and browser console. Try [serving the browser and API together](?page=api-browser). A custom Hono route can work perfectly without appearing in the generated document.
