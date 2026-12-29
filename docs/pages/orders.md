# Build the Orders API

Give a print shop four routes to create, list, read and update orders. You’ll write one model and one server, then check what SQLite saved.

## Define the order

Start with the [installed checkout](?page=start). Create `order.ts` at the repository root, beside `package.json`. Use a fresh checkout or keep any existing application files elsewhere.

```ts order.ts
import { z } from 'zod'

import { NamedResource } from 'seemsfine/models'

export const Order = NamedResource.extend({
  reference: z
    .string()
    .regex(/\S/)
    .meta({ constraints: { unique: true } }),
  total: z.number().positive(),
  quantity: z.int().positive().default(1),
})

export type Order = z.infer<typeof Order>
export type OrderModel = typeof Order
```

A [resource](?page=models) describes a complete record. `NamedResource` supplies an ID, timestamps, an enabled flag, a name and an optional description. The shop adds a reference, a positive total and a quantity that defaults to one.

The regular expression requires a nonblank character and preserves spaces. SQLite checks uniqueness across orders. The references `A123` and ` A123 ` are distinct.

## Register the collection

Create `app.ts` beside `order.ts`. A [collection](?page=collections) gives the model a route and a controller to handle requests.

```ts app.ts
import { Collection, FineServer } from 'seemsfine'

import { Order } from './order.ts'

const app = new FineServer()

app.register(new Collection({ name: 'orders', schema: Order }))
await app.open()

export default app
```

Register before opening so the server can check the model and install its constraints before accepting writes. Bun serves the default export when you run the file. The app has no DELETE route. Deletion requires an explicit opt-in.

## Start with empty storage

> **Use loopback.** These routes are public. Use made-up order details and keep this server on your own machine. Restarting it with this command discards all orders.

From the repository root, run the following command and leave it running.

```bash
FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=:memory: bun app.ts
```

In a second terminal, run the following commands in order. Keep this shell open so you can reuse its variables.

```bash
base=http://127.0.0.1:3000
curl -i "$base/orders"
```

Look for `200 OK`, an empty `data` array and `meta.pagination.totalItems` of `0`.

## Save an order

Send the writable fields directly in the body. The first order is a small print run.

```bash
curl -i "$base/orders" \
  -H 'Content-Type: application/json' \
  -d '{"name":"First order","reference":"A123","total":5}'
```

Expect `201 Created`. Your ID and timestamps will differ.

```json
{
  "data": {
    "enabled": true,
    "id": "7f30e3bb-f7fd-4025-81e0-0de716c397c9",
    "createdAt": "2026-12-29T11:49:15.780Z",
    "updatedAt": "2026-12-29T11:49:15.780Z",
    "name": "First order",
    "reference": "A123",
    "total": 5,
    "quantity": 1
  }
}
```

Repeat the POST. You should get `409 Conflict` because the first order already owns `A123`. Keep that order for the next step. For a genuinely new order, choose another reference.

## Read and change the quantity

Find the saved order by reference and capture its ID. The `-g` flag lets curl send square brackets in [query parameters](?page=queries).

```bash
id=$(curl -gsS "$base/orders?filter[reference]=A123" |
  bun -e 'console.log((await Bun.stdin.json()).data[0].id)')
curl -i "$base/orders/$id"
curl -i -X PATCH "$base/orders/$id" \
  -H 'Content-Type: application/json' -d '{"quantity":3}'
```

Both requests return `200 OK`. PATCH changes the quantity to `3` and updates the timestamp. The shop supplies the total independently, so it stays at `5`.

## Reject a bad change

The quantity must be a positive integer. Try zero, then ask for just the fields you care about.

```bash
curl -i -X PATCH "$base/orders/$id" \
  -H 'Content-Type: application/json' -d '{"quantity":0}'
curl -i "$base/orders/$id?fields=quantity,total"
```

The PATCH returns `422` with this [error envelope](?page=errors).

```json
{"errors":[{"status":422,"title":"validation error","detail":{"path":["quantity"]}}]}
```

The final GET returns `200` with the visible ID, `quantity: 3` and `total: 5` in `data`. The invalid change never reached storage. If you get `404`, check that the process is still running and the ID came from this run.

Stop the server with Ctrl+C. Next, [turn these checks into a test](?page=testing) or [save the database to disk](?page=persistence).
