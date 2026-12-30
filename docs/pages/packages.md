# Public package index

Find an import, its contract and a working example. This reference covers SeemsFine revision `7474f67e22811d781dd0d00611f879fd17fbcce8`.

## Choose an entry point

SeemsFine is a private Bun package. Use the [installed checkout](?page=start) or a [generated app](?page=starters) with its dependencies installed. Use the eight entry points below. Framework imports starting with `#` are internal. Generated apps define their own aliases, including `#app`.

A schema also exports the TypeScript type of its parsed value under the same name. For instance, `Resource` is both a Zod schema and the record type. Use `typeof Resource` or `ResourceModel` for the schema type.

## seemsfine

| Exports | Contract |
| --- | --- |
| `FineServer` | [Registration, Hono, startup and shutdown](?page=server) |
| `Collection`, `CollectionOptions` | [Generated routes and relationships](?page=collections) |
| `Action` | [Named HTTP operations](?page=actions) |
| `RegistrationOptions` | [Select MCP tools for a collection](?page=mcp) |
| `ApplicationDescription`, `CollectionDescription`, `ActionDescription` | [Application snapshots and OpenAPI](?page=openapi) |
| `ResourceModel` | [Base schema type](?page=models) |
| `RequestContext`, `RequestVariables`, `ServerEnv` | [Handler and middleware types](?page=middleware) |
| `parseJson` | [Parse and validate a request](?page=errors) |
| `FineConfig`, `config` | [Settings and defaults](?page=configuration) |
| `FineLogger`, `LogFields` | [Structured logging](?page=logging) |
| `FineError`, `ConfigurationError`, `InputValidationError`, `PreconditionFailedError`, `BadRequestError` | [Application errors and HTTP responses](?page=errors) |
| `DatastoreError`, `ConnectionError`, `QueryError`, `UniqueViolationError`, `ConstraintViolationError`, `RecordNotFoundError`, `TransactionError` | [Storage errors and HTTP responses](?page=errors) |

## seemsfine/models

[Model schemas and uniqueness](?page=models) covers `Resource`, `ResourceModel`, `NamedResource`, `NamedResourceModel`, `TenantResource`, `TenantResourceModel`, `ResourceFieldConstraints`, `ResourceSchemaConstraints`, `UniqueOptions` and `UniqueConstraint`. See also [tenant domain rules](?page=tenants).

## seemsfine/controllers

[Controller methods](?page=controllers) cover `Controller`, `ParentIds` and the types `QueryInput` and `QueryParams`. The runtime query schema lives in `seemsfine/web`.

## seemsfine/middleware

[Request middleware](?page=middleware) covers `requestContext`, `httpLogging`, `domain` and the types `RequestContext`, `RequestVariables`, `FineRequestVariables` and `ServerEnv`.

## seemsfine/web

| Exports | Contract |
| --- | --- |
| `PaginationParams`, `QueryParams` | [List queries, fieldsets and inclusion](?page=queries) |
| `ResourceResponse`, `ListResponse`, `ResponseLinks`, `ResponseMeta`, `ErrorResponse`, `ResponseError` | [HTTP operations and response schemas](?page=http) |
| `createOpenApi` | [Generate a document](?page=openapi) and [try it in the browser](?page=api-browser) |

## seemsfine/datastores

[Storage contracts](?page=datastores) cover `openDatastore`, `createSqliteDatastore`, `SqliteDatastore`, `Datastore`, `DatastoreScope`, `DatastoreOperations`, `DatastoreRecord`, `Relationship`, `ListFilter`, `ListPage` and `ListSort`.

## seemsfine/config

[Configuration](?page=configuration) covers `FineConfig` and `config`. Both are also available from `seemsfine`.

## seemsfine/services

[Live services](?page=server) covers `initializeConfig`, `initializeLogger`, `config`, `log` and `datastore`. The three paths exporting `config` share one binding.
