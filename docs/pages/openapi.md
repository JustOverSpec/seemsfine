# Application descriptions and OpenAPI

Inspect registered collections and actions without opening a database, or serve an OpenAPI 3.1 document that uses the request origin.

## Generate a document offline

> **Review metadata before publishing.** Request schemas can describe writable secrets even when output hides them. Examples and defaults can appear verbatim. Use fictitious values, keep dynamic defaults pure and avoid overriding generated keywords such as `properties` or `additionalProperties`.

Use this complete script at the checkout root. Run `bun describe.ts` in Solo mode. It prints a JSON document containing `/orders` and `/orders/{id}` without starting the app.

```ts describe.ts
import { Collection, FineServer } from 'seemsfine'
import { createOpenApi } from 'seemsfine/web'

import { Order } from './examples/06-data-models.ts'

const app = new FineServer()

app.register(new Collection({ name: 'orders', schema: Order }))
const description = await app.describe()
const document = createOpenApi(description, { title: 'Orders', version: '1.0.0' })

console.log(JSON.stringify(document, null, 2))
```

`bun examples/08-openapi.ts` performs the same export. See [Try the API in Scalar](?page=api-browser) to save and load the result. In a [generated app](?page=starters), use `bun run describe` for the snapshot or `bun run openapi` for the document.

## ApplicationDescription

`app.describe(): Promise<ApplicationDescription>` returns a detached snapshot. Import the description types from `seemsfine`. Editing a result does not change the app or later descriptions.

| Property | Contents |
| --- | --- |
| `deploymentMode` | `SOLO` or `MULTI` |
| `deploymentDomain` | Configured base hostname |
| `collections` | `CollectionDescription[]` in registration order |
| `actions` | `ActionDescription[]` in registration order |
| `tenants` | Optional `CollectionDescription` for the Multi registry, separate from application collections |

Before startup, each call initializes configuration if needed and checks current reserved paths, input declarations and links using separate inclusion maps. It can reject invalid declarations, relationships or schema conversion. It cannot check existing database contents or adapter capabilities.

## CollectionDescription

| Property | Contents |
| --- | --- |
| `name`, `path`, `deletable` | Collection name, Hono path including any parent parameters and permanent deletion setting. |
| `create`, `update` | Input JSON Schemas for POST and PATCH. Top-level patch defaults are removed. Nested defaults may still apply. |
| `output` | Output JSON Schema for visible model fields. |
| `queryFields` | Map expressed as an object from eligible field name to `string`, `number`, `boolean`, `date`, `time` or `datetime`. |
| `relationships` | Array of [Relationship](?page=datastores) rules with optional `alias`. Hidden links still appear as constraints without expansion aliases. |
| `uniqueConstraints` | Array of field names or [UniqueConstraint](?page=models) objects. |

Unrepresentable Zod values can generate unconstrained schemas. Code inside methods, arbitrary refinements, custom Hono routes and application access rules need separate documentation.

## ActionDescription

Each [action](?page=actions) contributes its `name`, `method`, `path` and JSON Schemas for `input` and `output`. The handler and tool selection stay private. Raw Hono routes have no entry in the snapshot or document.

## createOpenApi

`createOpenApi(description, options?)` from `seemsfine/web` synchronously returns a plain document with `openapi: "3.1.0"`, `info`, `paths` and `components.schemas`. Pass a valid `ApplicationDescription`, normally from `app.describe()`.

| Option | Type and default | Effect |
| --- | --- | --- |
| `title` | string · `SeemsFine` | `info.title` |
| `version` | string · `unversioned` | `info.version` for your API |
| `origin` | optional URL string | Solo uses its origin or `/`. Multi uses its scheme and port, defaulting to HTTPS with no explicit port. Invalid nonempty URLs throw. |

Server URLs are on path items. Multi uses `deployment.{base}` for `/tenants` and a `{tenant}` variable for `/tenant` and application paths. The variable defaults to `tenant1`. Replace it with a registered label before sending requests.

For each collection, the generator separates create and update input, full record output and selectable GET output. Expanded fields use separate sparse target schemas. Operation IDs combine the normalized collection name with `_list`, `_create`, `_read`, `_update` or `_delete` where enabled. Name collisions gain underscores. HEAD has no separate entry.

For an action, the operation ID is its declared name. GET input fields become query parameters. Other methods take a required JSON body. The `200` response wraps the output schema in `data`.

## Built-in HTTP document

By default, `app.open()` prepares the snapshot and document once after installing storage rules. A failure prevents readiness. A running server reuses its snapshot until shutdown. Reopening rebuilds it.

| Mode | Built-in GET and HEAD |
| --- | --- |
| Solo | `/openapi.json` on the application host |
| Multi | `/openapi.json` only on `docs.` followed by the deployment domain |

GET returns `200` with JSON, `Cache-Control: private, no-cache` and a quoted `ETag` containing the SHA-256 digest of the exact document bytes. Cache per origin and send the tag in `If-None-Match` on the next GET or HEAD. A match returns `304`. HEAD never sends a body. The [CLI](?page=cli) revalidates cached metadata on each remote command.

Each response uses its request origin without rebuilding schemas. Verify the externally visible scheme, host and port when using a proxy.

The document is public by default and runs before application middleware. Set `FINE_OPENAPI_ENABLED=false` to skip built-in generation and serving. This leaves the path available to application handlers. Offline `createOpenApi()` and [MCP](?page=mcp) still work.

Only when both `FINE_OPENAPI_ENABLED=false` and `FINE_MCP_ENABLED=false` does a running server wait until the first `app.describe()` to build its snapshot. See [deployment precautions](?page=deployment).
