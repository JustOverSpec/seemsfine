import { FineServer } from 'seemsfine'
import { getDatastore } from 'seemsfine/services'

// Set FINE_SQLITE_PATH=:memory: to use a temporary database.
const app = new FineServer()

app.get('/db', async (c) => {
  await getDatastore().ping()

  return c.json({ database: 'connected' })
})

await app.open()

export default app
