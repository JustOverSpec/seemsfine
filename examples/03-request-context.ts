import { FineServer } from 'seemsfine'
import { log } from 'seemsfine/services'

const app = new FineServer()

app.get('/orders/:id', (c) => {
  const { requestId, elapsedMs } = c.var

  log.info({ requestId, orderId: c.req.param('id') }, 'Loading order')

  return c.json({ requestId, elapsedMs: elapsedMs() })
})

await app.open()

export default app
