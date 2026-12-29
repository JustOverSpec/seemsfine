import { Collection, FineServer } from 'seemsfine'
import { createOpenApi } from 'seemsfine/web'

import { Order } from './06-data-models.ts'

const app = new FineServer()
const orders = new Collection({ name: 'orders', schema: Order })

app.register(orders)

// Describe the registered routes before opening the server so this export needs no database.
const description = await app.describe()
const document = createOpenApi(description, { title: 'Orders', version: '1.0.0' })

console.log(JSON.stringify(document, null, 2))
