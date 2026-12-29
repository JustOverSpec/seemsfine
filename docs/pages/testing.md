# Test the Orders API

Prove a rejected update leaves the saved order alone. Run the same HTTP handlers as curl without starting a listener or sharing a database with the shop.

## Import the application

Use `order.ts` and `app.ts` from [Build the Orders API](?page=orders). Save this file as `orders.test.ts` beside them at the repository root.

```ts orders.test.ts
import { afterAll, expect, test } from 'bun:test'

import { ErrorResponse, ResourceResponse } from 'seemsfine/web'

import app from './app.ts'
import { Order } from './order.ts'

const response = ResourceResponse.extend({ data: Order })
const headers = { 'Content-Type': 'application/json' }

afterAll(() => app.close())

test('a rejected quantity leaves the order intact', async () => {
  const created = await app.request('/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'First order', reference: 'A123', total: 5 }),
  })

  expect(created.status).toBe(201)
  const { data } = response.parse(await created.json())

  expect(data.quantity).toBe(1)
  const path = '/orders/' + data.id
  const rejected = await app.request(path, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ quantity: 0 }),
  })

  expect(rejected.status).toBe(422)
  const { errors } = ErrorResponse.parse(await rejected.json())

  expect(errors[0]?.detail).toEqual({ path: ['quantity'] })
  const read = await app.request(path)

  expect(read.status).toBe(200)
  expect(response.parse(await read.json()).data).toEqual(data)
})
```

Importing `app.ts` runs `await app.open()`. Bun serves its default export only when you run that module as the server entry point. The test calls Hono’s `app.request()` and gets a standard `Response`. The [response schemas](?page=http) check the envelope, and `Order` checks the complete record this route returns.

## Run just this test

> **Choose temporary storage first.** The test writes an order. Set the environment on the command so the server sees it before the import opens a connection.

```bash
FINE_DEPLOYMENT_MODE=SOLO FINE_SQLITE_PATH=:memory: bun test ./orders.test.ts
```

Expect one passing test. The warning for the rejected PATCH is intentional. Run the same command again. It should pass again because each process starts with empty storage.

## Make the test catch a mistake

Temporarily change `quantity: 0` to `quantity: 2` in the PATCH and rerun. The status assertion should report `200` where it expected `422`. Restore zero and confirm the pass. Checking the final read also catches a handler that writes first and reports failure afterward.

## Keep tests independent

Only one [FineServer](?page=server) can be active per process. Await `app.close()` after the suite. If you supply a datastore, close it yourself afterward. Run tests of different deployment settings in separate processes because configuration survives a server restart.

For Multi, use absolute URLs with registered hostnames as shown in [tenant management](?page=multi). To test a restricted response, replace `Order` in the response assertion with a schema for the public fields. Check that private keys are absent in the raw body before parsing, since Zod can strip unknown keys.

Next, [keep orders across restarts](?page=persistence).
