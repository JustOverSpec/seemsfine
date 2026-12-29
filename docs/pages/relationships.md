# Link orders to shops and artists

Nest each order under its shop, optionally assign an artist and read both names in one request. Keep historical orders when an artist leaves.

## Declare a parent and a reference

A parent determines the URL and limits which orders a request can reach. A reference is a field the client can set. Both must point to valid targets in the same owner scope.

![Each order gets its required shop ID from the URL and its nullable artist ID from the body.](./diagrams/relationships.svg)

Use `order.ts` from [Build the Orders API](?page=orders). At the repository root, create `studio.ts`. This example replaces the original global reference constraint with a per-shop key so two shops can use the same number.

```ts studio.ts
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { NamedResource } from 'seemsfine/models'

import { Order } from './order.ts'

const ShopOrder = Order.extend({
  shopId: z.uuid(),
  artistId: z.uuid().nullable(),
  reference: z.string().regex(/\S/),
}).meta({
  constraints: {
    compoundUnique: [{ name: 'shopReference', fields: ['shopId', 'reference'] }],
  },
})
const shops = new Collection({ name: 'shops', schema: NamedResource, deletable: true })
const artists = new Collection({ name: 'artists', schema: NamedResource, deletable: true })
const orders = new Collection({
  name: 'orders',
  schema: ShopOrder,
  parent: shops,
  references: {
    artistId: { collection: artists, onDelete: 'setNull' },
  },
})
const app = new FineServer()

app.register(shops)
app.register(artists)
app.register(orders)
await app.open()

export default app
```

Register the same collection instances used in the links. The server checks the graph before publishing the database connection. Declaring `shopId` explicitly also makes it available in the model’s TypeScript type.

## Create both targets

> **Use disposable data on loopback.** This example enables permanent deletion of shops and artists. Anyone with access to the listener can use those routes.

Stop other examples and run the following command at the repository root.

```bash
FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=:memory: bun studio.ts
```

In a second terminal, create both records and capture the generated IDs.

```bash
base=http://127.0.0.1:3000
shop=$(curl -fsS "$base/shops" -H 'Content-Type: application/json' -d '{"name":"North"}' |
  bun -e 'console.log((await Bun.stdin.json()).data.id)')
artist=$(curl -fsS "$base/artists" -H 'Content-Type: application/json' -d '{"name":"Ada"}' |
  bun -e 'console.log((await Bun.stdin.json()).data.id)')
echo "$shop $artist"
```

Look for two UUIDs. If either is missing, check that you started `studio.ts` and that the port is correct.

## Create an order and include both names

Use the shop ID in the path. Putting it in the request body would return `422`.

```bash
orders="$base/shops/$shop/orders"
curl -i "$orders" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Cards\",\"reference\":\"C1\",\"total\":12,\"artistId\":\"$artist\"}"
curl -g "$orders?fields=name&include=shop,artist&fields[shop]=name&fields[artist]=name"
```

Expect `201`, then a list containing one order. The first record has `name` set to `Cards`, `shop.name` set to `North` and `artist.name` set to `Ada`. Each object retains its ID. You can leave the foreign keys out of `fields` and still request the linked records.

Repeat the POST to see `409` for the duplicate pair. The [compound constraint](?page=models) applies within this shop. Use the same reference in a different shop with its own URL and it can succeed.

## Check deletion behavior

> **Deleting the artist clears every reference to that artist in scope.** SQLite applies this policy without running the affected order controllers or whole-record refinements. Use it only when a null link leaves the order valid.

```bash
curl -i -X DELETE "$base/shops/$shop"
curl -i -X DELETE "$base/artists/$artist"
curl -i "$orders?include=artist"
```

Deleting the shop returns `409` because the default parent policy is `restrict`. Deleting the artist returns `204` with no body. The order still exists, with both `artistId` and `artist` set to `null`.

If historical orders should keep the artist’s name, disable the artist instead of deleting it. Existing links can still expand, but new assignments must point to an enabled artist. See [relationship policies](?page=collections) before opting into cascading deletes and [query syntax](?page=queries) for inclusion limits.
