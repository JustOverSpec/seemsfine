# What tenant isolation protects

A Blue order can be invisible on Green’s host and still be readable by anyone who can reach Blue’s host. Storage isolation and permission to make a request answer different questions.

## How the server finds the owner

Solo uses one application scope for every hostname. In Multi, the URL hostname selects a deployment-owned registration. The registration’s UUID owns the application records, so a hostname can change without rewriting those records.

![The deployment registry maps the Blue and Green hostnames to different UUIDs with separate order lists.](./diagrams/tenants.svg)

The deployment host serves the registry and cannot use ordinary collection routes. The documentation host serves the built-in document when enabled. A request to a tenant host needs one valid matching registration. [Try the same ID on both hosts](?page=multi) to see the distinction.

## Why changing the body cannot switch tenants

The server keeps the resolved registration on the request and remembers its identity. The registered route checks that identity before handing off to a custom controller. Replacing the tenant object can produce `403`. A resource cannot declare its own `tenantId` field.

The default controller obtains operations bound to the request’s owner. Reads, updates, lists, relationship lookups and uniqueness checks apply inside that scope. A record elsewhere appears missing. Within a tenant, a nested URL also has to match the stored parent chain.

A custom handler with raw datastore access can choose its own scope. Use the [controller](?page=controllers) with the original context when possible. Never build a storage scope from an untrusted tenant ID.

## Why disabled tenants still resolve

The enabled flag controls availability in default lists. Host lookup deliberately checks the registration even when disabled. A shop can disappear from an operator’s list while requests continue to succeed. To revoke access, change the gateway policy.

Deletion has a different guarantee. SQLite rejects removal of a registration that still owns records and checks tenant existence when writing. An in-flight write cannot recreate data under a deleted owner. A new registration with the same name gets a new ID.

## Where your access policy belongs

An HTTP caller can choose a hostname. Authenticate and authorize that choice at a trusted boundary that covers the registry, each tenant and the document. Prevent direct connections that bypass it. Apply application-specific checks to custom handlers and data that can be returned inline.

For example, permission to see an order may exclude the artist’s private contact information. Limit the target’s visible fields and test the order with `include=artist`. An internal GET reaches the server’s middleware without passing back through a network gateway. See the [deployment checks](?page=deployment).
