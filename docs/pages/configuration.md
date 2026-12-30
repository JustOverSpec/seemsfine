# Environment variables

Look up every supported setting, its parsed property and its effect on startup or requests.

## Read settings

`FineConfig` and `config` are available from `seemsfine` and `seemsfine/config`. `seemsfine/services` exports the same live `config`. Use `new FineConfig(env?: Readonly<Record<string, string | undefined>>)` to validate a settings map independently. The default input is `process.env`. An explicit map replaces the environment for this check.

```ts
import { FineConfig } from 'seemsfine/config'

const settings = new FineConfig({
  FINE_DEPLOYMENT_MODE: 'MULTI',
  FINE_DEPLOYMENT_DOMAIN: 'Shop.Example.com',
})

console.log(settings.deploymentDomain, settings.serverListenPort)
```

Expect `shop.example.com 3000`. An independent instance has read-only TypeScript properties and leaves shared settings unchanged. [Service initialization](?page=server) freezes and publishes its own instance once per process.

All input is text. Surrounding whitespace is trimmed. Blank and missing values take the default. Unknown keys are ignored. Validation covers all supported settings even if a particular option is unused. The first invalid value throws `ConfigurationError` with `Invalid configuration: VARIABLE` before a settings report appears.

## Listen address and startup

> **Default access is public.** The default bind address accepts traffic on all IPv4 interfaces. Set `FINE_SERVER_LISTEN_IP=127.0.0.1` before starting local examples.

| Variable and property | Type and default | Accepted values and effect |
| --- | --- | --- |
| `FINE_SERVER_LISTEN_IP` · `serverListenIp` | string · `0.0.0.0` | IPv4 or IPv6 address. Hostnames fail validation. |
| `FINE_SERVER_LISTEN_PORT` · `serverListenPort` | number · `3000` | Numeric conversion must yield an integer from 1 to 65535 inclusive. |
| `FINE_SERVER_SILENT_STARTUP` · `serverSilentStartup` | boolean · `true` | Exactly `true` or `false`. False prints settings, their sources and startup progress to stderr. Independent of application logging. |

The repository’s `.env.example` requests startup output and pretty logs. Copying it changes both defaults. Review settings output before sharing it.

## Deployment

| Variable and property | Type and default | Accepted values and effect |
| --- | --- | --- |
| `FINE_DEPLOYMENT_MODE` · `deploymentMode` | string · `SOLO` | `SOLO` uses one owner. `MULTI` selects a registered owner by hostname and enables management routes. |
| `FINE_DEPLOYMENT_DOMAIN` · `deploymentDomain` | string · `seemsfine.localhost` | Valid domain without scheme, path or port. Lowercased during parsing. Supplies the base for [Multi hosts](?page=tenants). |
| `FINE_OPENAPI_ENABLED` · `openApiEnabled` | boolean · `true` | Exactly `true` or `false`. Generate and serve [OpenAPI](?page=openapi) at `/openapi.json`. |
| `FINE_MCP_ENABLED` · `mcpEnabled` | boolean · `true` | Exactly `true` or `false`. Serve [MCP tools](?page=mcp) over HTTP at `/mcp`. |

These settings are independent. Disabling either leaves collection and action routes active. Restart the process after changing them.

## Database

| Variable and property | Type and default | Accepted values and effect |
| --- | --- | --- |
| `FINE_DATASTORE_BACKEND` · `datastoreBackend` | string · `sqlite` | Only `sqlite` is supported. |
| `FINE_SQLITE_PATH` · `sqlitePath` | string · `.runtime/seemsfine.sqlite` | Nonempty local file path, absolute or relative to the working directory. `:memory:` lasts for one connection. |
| `FINE_DATASTORE_CONNECTION_ERROR_ACTION` · `datastoreConnectionErrorAction` | string · `respond` | On a request-time `ConnectionError`, `respond` logs and returns 503. `exit` logs at fatal and terminates the process with exit code 1. Startup failures reject `open()`. |

Use a stable writable path for [persistent data](?page=persistence). Choose `exit` only when a supervisor will handle termination and recovery.

## Application logging

| Variable and property | Type and default | Accepted values and effect |
| --- | --- | --- |
| `FINE_SERVER_LOG_LIBRARY` · `serverLogLibrary` | string · `logtape` | `logtape`, `pino` or `evlog`. Install the [selected backend](?page=logging). |
| `FINE_SERVER_LOG_FORMAT` · `serverLogFormat` | string · `json` | `json` for structured logs or `pretty` for terminal output. |
| `FINE_SERVER_LOG_LEVEL` · `serverLogLevel` | string · `info` | Minimum severity in ascending order, `trace`, `debug`, `info`, `warn`, `error`, `fatal`. `silent` suppresses all application logs. |

## Check the defaults

From the checkout root, inspect the defaults without reading your shell settings or opening a database.

```bash
bun -e "import { FineConfig } from 'seemsfine/config'; console.log(new FineConfig({}))"
```
