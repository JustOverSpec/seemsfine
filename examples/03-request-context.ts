import { FineServer } from 'seemsfine'

const app = new FineServer()

app.get('/orders/:id', (c) => {
  const { requestId, logger, elapsedMs } = c.var

  logger.info({ orderId: c.req.param('id') }, 'Loading order')

  return c.json({ requestId, elapsedMs: elapsedMs() })
})

await app.open()

export default app
