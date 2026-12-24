import { FineServer } from 'seemsfine'

// Set FINE_SQLITE_PATH=:memory: to use a temporary database.
const app = new FineServer()

app.get('/db', async (c) => {
  await app.datastore.ping()

  return c.json({ database: 'connected' })
})

await app.open()

export default app
