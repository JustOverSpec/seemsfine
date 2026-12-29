# Collection HTTP operations

Look up the request body, success status and response shape for every generated operation.

## Routes

> **Public by default.** Anyone who can reach these routes can use them. Protect the listener and all hosts [before deployment](?page=deployment).

For [Orders](?page=orders), the collection path is `/orders` and the item path is `/orders/{id}`. Replace braces with actual path values. A [nested collection](?page=collections) includes every ancestor ID before the child path. See also the [interactive Orders reference](?page=api) and [Multi management routes](?page=tenants).

| Operation | Input | Success |
| --- | --- | --- |
| `POST /orders` | JSON object containing writable fields | 201 and `ResourceResponse` with the created record. |
| `GET /orders` | Optional [query parameters](?page=queries) | 200 and `ListResponse`, including when empty. |
| `GET /orders/{id}` | Optional `fields` and `include` selectors | 200 and `ResourceResponse`, including disabled records. |
| `PATCH /orders/{id}` | JSON object containing changes | 200 and `ResourceResponse` with the updated record. |
| `DELETE /orders/{id}` | No body needed. Requires `deletable: true`. | 204 with no body. A subsequent delete returns 404. |
| `HEAD` on either GET path | Same selectors as GET | GET status and headers without a body. |

Unregistered operations such as PUT or DELETE without opt-in normally return 404. Custom Hono routes can add operations. Responses include [X-Request-Id](?page=middleware) once the server is ready.

## Request bodies

Use `Content-Type: application/json`. Submit fields directly, without a `data` or `attributes` wrapper. This contract borrows conventions from JSON:API but uses ordinary JSON. The built-in parser reads the body as JSON even if the media type is absent.

```http
POST /orders HTTP/1.1
Host: 127.0.0.1:3000
Content-Type: application/json

{"name":"Flyers","reference":"P100","total":25}
```

The server supplies a UUID, identical creation and update timestamps, and any parent ID from the URL. Model defaults apply on creation. A duplicate reference returns 409.

PATCH accepts a subset by default, including an empty object. [Controller inputs](?page=controllers) can require specific fields. The server checks the merged record and refreshes `updatedAt`. Omitted top-level fields stay as stored. A supplied object replaces the whole nested field. Unknown, read-only, parent or ownership keys give 422.

Only reads apply selectors. POST and PATCH return all visible fields. A registered response excludes undeclared properties, top-level `password` and controller omissions. Nested objects retain their contents.

## Disable, restore or remove

Send `{"enabled":false}` in PATCH to remove a record from default lists and prevent new links. Existing links, reads by ID and updates still work. Send `{"enabled":true}` to restore it. Disabling neither releases a unique value nor blocks access.

> **DELETE is permanent.** Check the collection’s [deletion policies](?page=collections) first. A cascade can remove other records. SQLite can clear nullable references without running dependent controllers.

A restricted link blocks deletion with 409. A missing, already deleted or out-of-scope record yields 404. Skip JSON parsing on 204.

## Response schemas

Import each name from `seemsfine/web` as a Zod schema or a same-named TypeScript type. `.parse(body)` returns the validated envelope or throws a Zod error. `.safeParse(body)` returns a success or failure result. The generic data schemas check object shape only. Add a model validator if you expect a specific set of fields.

| Schema | Required contents |
| --- | --- |
| `ResourceResponse` | `data` as a string-keyed object. |
| `ListResponse` | `data` as an array of objects, `links` as `ResponseLinks` and `meta` as `ResponseMeta`. |
| `ResponseLinks` | `self`, `first`, `last`, `prev`, `next`. Paths start with one slash and contain no whitespace or backslashes. Only prev and next can be null. |
| `ResponseMeta` | `pagination` with numeric `page.number` and `page.size`, nonnegative integer `totalItems` and `totalPages`, booleans `hasNextPage` and `hasPrevPage`. |
| `ResponseError` | Integer `status` from 400 to 599 and nonempty `title`. Optional `detail` is a string, JSON object or array. |
| `ErrorResponse` | Nonempty `errors` array of [ResponseError](?page=errors) objects. |

This standalone example validates the shape of a sparse response. Requiring the complete Order model here would reject an intentional field selection.

```ts
import { z } from 'zod'

import { ResourceResponse } from 'seemsfine/web'

const summary = ResourceResponse.extend({
  data: z.object({
    id: z.uuid(),
    name: z.string(),
  }),
})

console.log(summary.parse({ data: { id: crypto.randomUUID(), name: 'Flyers' } }))
```

## Example list response

An empty `GET /orders` returns this body at default pagination. Follow the server’s [page links](?page=queries) on the same origin.

```json
{
  "data": [],
  "links": {
    "self": "/orders?page%5Bnumber%5D=1&page%5Bsize%5D=20",
    "first": "/orders?page%5Bnumber%5D=1&page%5Bsize%5D=20",
    "last": "/orders?page%5Bnumber%5D=1&page%5Bsize%5D=20",
    "prev": null,
    "next": null
  },
  "meta": {
    "pagination": {
      "page": { "number": 1, "size": 20 },
      "totalItems": 0,
      "totalPages": 0,
      "hasNextPage": false,
      "hasPrevPage": false
    }
  }
}
```
