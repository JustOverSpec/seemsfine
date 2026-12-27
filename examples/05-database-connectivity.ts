import { FineServer } from 'seemsfine'
import { datastore } from 'seemsfine/services'

// Set FINE_SQLITE_PATH=:memory: to try the connection without creating a database file.
const app = new FineServer()

app.get('/db', async (c) => {
  await datastore.ping()

  return c.json({ database: 'connected' })
})

await app.open()

export default app
