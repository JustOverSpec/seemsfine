# Add a business rule

Give the print shop a private reference, limit orders to 100 copies and offer a summary endpoint that returns only what the workshop needs.

## Put each check where it can work

Start with `order.ts` from [Build the Orders API](?page=orders). Keep the original `app.ts`. Save the following independent server as `workshop.ts` next to it.

- A positive integer and a quantity ceiling apply to the complete record, including at creation. Use a pure model refinement.
- A client may only update the quantity. Narrow the controller’s PATCH input.
- A quote over 500 needs staff review before the quantity changes. Check the stored total in an override before calling the base method.
- The internal reference remains writable on creation. Omit it from registered responses.

```ts workshop.ts
import type { RequestContext } from 'seemsfine'
import type { ParentIds } from 'seemsfine/controllers'
import { Collection, FineServer, InputValidationError } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { log } from 'seemsfine/services'

import { Order } from './order.ts'

const PrintOrder = Order.refine((order) => order.quantity <= 100, { path: ['quantity'] })

class WorkshopController extends Controller<typeof PrintOrder> {
  static readonly updateInput = Order.pick({ quantity: true })
  static readonly omit = ['reference']

  /** Reject changes to large quotes before a write can reach the workshop. */
  override async update(c: RequestContext, id: string, input: unknown, parents: ParentIds = {}) {
    const order = await super.get(c, id, parents)

    if (order.total > 500) {
      throw new InputValidationError(422, 'Ask staff to review this quote')
    }

    return super.update(c, id, input, parents)
  }
}

const app = new FineServer()
const orders = new Collection({ name: 'orders', schema: PrintOrder, controller: WorkshopController })

app.use('/orders/*', async (c, next) => {
  await next()
  log.info({ requestId: c.var.requestId, status: c.res.status }, 'Workshop request')
})
app.get('/workshop', async (c) => {
  const { records, total } = await orders.controller.list(c, { sort: [{ field: 'name', descending: false }] })

  return c.json({ total, jobs: records.map(({ id, name, quantity }) => ({ id, name, quantity })) })
})
app.register(orders)
await app.open()

export default app
```

## Check what the workshop sees

> **Use a local test database.** A hidden reference is still stored. The application has no staff authentication or approval flow. This example rejects the edit for every caller.

From the repository root, stop the previous server and run the following command.

```bash
FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=:memory: bun workshop.ts
```

In another terminal, create a large quote. Check the response and the workshop summary.

```bash
base=http://127.0.0.1:3000
curl -i "$base/orders" -H 'Content-Type: application/json' \
  -d '{"name":"Catalogs","reference":"PRIVATE-1","total":550}'
curl -i "$base/workshop"
curl -i "$base/orders?fields=reference"
```

Expect `201` with no `reference`, then `200` with `total: 1` and a job containing only `id`, `name` and `quantity`. Asking for the hidden field returns `422`. The summary returns the first page of jobs, with the count across all matching pages.

## Check the cutoff and refinement

```bash
id=$(curl -sS "$base/workshop" | bun -e 'console.log((await Bun.stdin.json()).jobs[0].id)')
curl -i -X PATCH "$base/orders/$id" -H 'Content-Type: application/json' -d '{"quantity":2}'
curl -i "$base/orders/$id"
curl -i "$base/orders" -H 'Content-Type: application/json' \
  -d '{"name":"Posters","reference":"P-1","total":500,"quantity":101}'
```

The override returns `422` with the review message. The GET still shows one copy. The final POST fails validation at `quantity`. Change `101` to `100` and repeat that POST. It succeeds because the earlier failure left `P-1` available. The new quote is exactly 500, so a quantity change on its ID is allowed.

## Preserve the same safeguards in custom code

Hono runs middleware in registration order. The extra log runs for matching order requests because it precedes `app.register(orders)`. It does not protect [built-in endpoints](?page=deployment). Use `c.var.requestId` to find the corresponding HTTP entry in the [logs](?page=logging).

A [direct controller call](?page=controllers) keeps the request’s owner scope but skips the registered route’s response filtering. Choose output fields explicitly, including inside nested objects. Marking a field `readOnly` limits input. Only visibility rules control what registered responses reveal.

Forward all parent IDs. Keep request state on the context because one controller instance serves many requests. A read followed by a write in an override is not one transaction. For a rule involving multiple records, prefer a [database constraint](?page=models) where possible. Document code-only rules separately from the [OpenAPI description](?page=openapi).
