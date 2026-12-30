# Glossary

Use these terms to tell a declaration from a saved value, a request from a controller call and a hostname from a storage owner.

## Application code

| Term | Meaning |
| --- | --- |
| [FineServer](?page=server) | A Hono application that wires shared services, middleware, collections and actions. |
| [Resource](?page=models) | A Zod schema for a kind of stored data. `Resource` supplies the base fields. |
| Model | The schema used for a collection. `Order` is a model, and `typeof Order` is its schema type. |
| Record | One stored instance of a resource, identified by its ID within a collection and owner. |
| [Collection](?page=collections) | The declaration connecting a model, name, path, controller and any links. |
| [Action](?page=actions) | A named HTTP operation with a handler and declared input and output schemas. |
| [Controller](?page=controllers) | The shared instance that handles operations on a collection. Its direct results may include private fields. |
| Refinement | A pure Zod check that accepts or rejects a value without changing it. |
| Constraint | A storage rule, such as requiring unique references across an owner’s orders. |

## Requests and responses

| Term | Meaning |
| --- | --- |
| [Context](?page=middleware) | Hono’s per-request object, usually named `c`. It carries request variables and response helpers. |
| [Envelope](?page=http) | The JSON object around `data` or `errors`. Lists also include links and metadata. |
| Writable | Accepted in the input for a particular operation. |
| Read-only | Supplied by the server, route or model, so a registered write rejects a client-supplied value. |
| Visible | Eligible for registered output. A field can be writable and hidden at the same time. |
| [Fieldset](?page=queries) | The selected top-level fields on a GET, for example `fields=name,total`. |
| [Inclusion](?page=relationships) | An inline expansion of a parent or reference using its alias, such as `include=artist`. |
| [Application description](?page=openapi) | A detached snapshot of collection and action metadata used for OpenAPI and MCP. |
| [MCP tool](?page=mcp) | A collection operation or action exposed through the Model Context Protocol at `/mcp`. |

## Ownership and storage

| Term | Meaning |
| --- | --- |
| [Datastore](?page=datastores) | A connection that provides storage operations for one chosen scope at a time. SQLite is the built-in implementation. |
| Owner scope | The boundary for reads, writes and constraints. It can be Solo, deployment or a tenant UUID. |
| [Solo](?page=isolation) | One application owner regardless of hostname. |
| [Multi](?page=multi) | Multiple tenant owners selected by registered hostname, plus a separate deployment registry. |
| [Tenant](?page=tenants) | A registration with a domain and an ID that owns application records in Multi. |
| Parent | A required relationship supplied through the URL that scopes a child collection. |
| Reference | A declared field linking a record to a target by ID. An order number named `reference` is just a string unless a relationship is declared. |
| Alias | The name used for an included link, such as `artist` for `artistId`. |
