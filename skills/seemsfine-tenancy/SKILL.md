---
name: seemsfine-tenancy
description: Choose Solo or Multi in SeemsFine, register tenants over HTTP, route HTTP and MCP requests by host, preserve owner IDs across domain changes, and protect management access.
---

# Select the data owner

Choose the mode before `app.describe()` or `app.open()`. Settings persist across restarts in the same Bun process.

- **Solo** (default) serves one owner on any hostname. Skip registration. `c.var.tenant` is undefined.
- **Multi** selects a registration from the request URL hostname. Use absolute URLs with `app.request()`. A relative path targets localhost and can produce a misleading 404.

## Register a local tenant

For a fresh Bun process set `FINE_DEPLOYMENT_MODE=MULTI`, `FINE_DEPLOYMENT_DOMAIN=example.com` and `FINE_SQLITE_PATH=:memory:`. Register app collections and actions before opening. With the app open, make these in-process requests.

```ts
const registration = await app.request('http://deployment.example.com/tenants', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'North', domain: 'north.example.com' }),
})

if (registration.status !== 201) throw new Error(await registration.text())

const current = await app.request('http://north.example.com/tenant')

console.log(current.status, await current.json())
```

Expect 200 and the registered tenant in `data`. Close the local app in `finally`. Use one lowercase label below the base domain. Reserve `deployment` for GET and POST on `/tenants` and `docs` for the default `/openapi.json`. Use tenant hosts for application routes and GET, PATCH or DELETE on singular `/tenant`. Unknown hosts return 404.

## Route MCP calls

When MCP is enabled, serve `/mcp` on the Solo application host or a registered Multi tenant host such as `http://north.example.com/mcp`. Tool calls use `app.request()` to run the registered route and its middleware for the same tenant. Tenant management stays outside MCP.

## Preserve ownership and control access

- Pass the original context `c` to collection controllers. Read the resolved owner from `c.var.tenant.id` after checking the tenant exists. Keep `tenantId` out of models and request bodies. The collection name `tenants` is reserved in both modes.
- Rename via PATCH on the current tenant host. Verify the new domain sees the same UUID and records. A new POST generates a different UUID. Preserve original owner UUIDs when migrating. Deleting a tenant with records returns 409.
- Register a second tenant and confirm it cannot fetch the first tenant's record by ID or see it in a list. Host selection supplies no authentication. Disabling a tenant hides it from default lists but its host still resolves.
- Keep local listeners on loopback. Tool selection grants no authorization. Before exposure, authenticate and authorize at a trusted gateway on every host and block direct access. Protect `/mcp` itself because internal calls skip the gateway. Built-in tenant management, OpenAPI and MCP handlers run before middleware added with `app.use()`.
