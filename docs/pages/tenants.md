# Tenant hosts and operations

Find the host that serves each route and the requirements for creating, renaming or deleting a registration.

## Solo and Multi

> **A hostname selects data. It does not identify a caller.** Protect registration, documentation and application routes outside FineServer. Block traffic that can bypass your gateway. Application middleware runs too late to secure the built-in management, MCP and documentation handlers.

`FINE_DEPLOYMENT_MODE=SOLO` is the default. It accepts any hostname, uses one Solo owner and leaves `c.var.tenant` undefined. There are no built-in tenant management routes. The built-in [OpenAPI document](?page=openapi) and [MCP endpoint](?page=mcp) use the application host by default.

`FINE_DEPLOYMENT_MODE=MULTI` enables the registry and requires a registered hostname for application requests. Choose a base using [FINE_DEPLOYMENT_DOMAIN](?page=configuration). The example below uses `example.com`. The default is `seemsfine.localhost`.

## Host and route table

| Host | Request | Success |
| --- | --- | --- |
| `deployment.example.com` | `POST /tenants` | 201 with the new registration |
| `deployment.example.com` | `GET /tenants` | 200 with a filtered, paginated registration list |
| `blue.example.com` | `GET /tenant` | 200 with Blue’s registration |
| `blue.example.com` | `PATCH /tenant` | 200 with the updated registration |
| `blue.example.com` | `DELETE /tenant` | 204 with no body if Blue owns no records |
| `blue.example.com` | Application routes | Results scoped to Blue on registered collection routes |
| `blue.example.com` | `POST /mcp` | MCP discovery and tool calls for Blue when enabled |
| `docs.example.com` | `GET /openapi.json` | 200 with the document if enabled |

GET routes also support HEAD without a body. The management operations follow the [collection HTTP contract](?page=http) and [query rules](?page=queries). Use `/tenant` on the tenant host instead of appending a registration ID to `/tenants`.

The deployment host cannot reach application routes. Management paths on the wrong host or with an unsupported method return 404. The base domain, nested labels, unknown registrations and other requests to the docs host return 404. The collection name `tenants` is reserved in both modes. Multi also reserves the collection and action paths `/tenant` and `/tenants`.

## Registration fields

Send this body to `POST /tenants` on the deployment host for the example domain. Follow [Run two tenants locally](?page=multi) for executable requests.

```json
{"name":"Blue","domain":"blue.example.com","description":"North print shop"}
```

| Field | POST and PATCH rules |
| --- | --- |
| `name` | Required on creation, 2–64 characters. |
| `domain` | Required on creation. Unique, valid lowercase hostname exactly one label below the deployment domain. No scheme, port or path. `docs` and `deployment` are reserved. |
| `description` | Optional, null or 1–128 characters. |
| `enabled` | Optional boolean, true by default. Affects listing only. |
| `id`, `createdAt`, `updatedAt` | Server-managed. Supplying them gives 422. |

The [TenantResource schema](?page=models) checks format and lowercase. Management adds the deployment-specific suffix and reserved-label checks. Mixed case on POST or PATCH returns 422 with `Tenant domains must be lowercase.` A domain already in use gives 409, even when its registration is disabled.

## Resolution and ownership

The server takes the hostname from the request URL, ignoring the port. URL parsing normalizes host case. A separate `X-Forwarded-Host` header does not override the URL. A proxy must supply the intended URL and enforce which callers may use each host.

Resolution performs an exact deployment-scoped lookup and requires one valid matching registration. Missing, ambiguous or malformed records yield 404. The server freezes the selected record on [c.var.tenant](?page=middleware). Its UUID owns the application data. See [tenant isolation](?page=isolation) for the storage boundary.

## Rename, suspend or delete

PATCH the current host’s `/tenant` with `{"domain":"indigo.example.com"}`. The UUID and records stay put. Subsequent requests use the new hostname. Arrange DNS, certificates and gateway changes separately.

PATCH with `{"enabled":false}` hides a registration from the default list. It still resolves and serves application requests. List disabled registrations with `GET /tenants?filter[enabled]=false` on the deployment host. To suspend access, block that host at the gateway.

> **Deleting a registration is permanent.** A later POST for the same domain generates another UUID. Review [upgrade and migration precautions](?page=deployment) before changing existing owner mappings.

DELETE on `/tenant` checks all collections atomically, including disabled records and data from retired collections. Remaining records cause 409 and preserve the registration. A successful delete removes the hostname mapping. A stale in-flight tenant insert cannot recreate data under the deleted owner.
