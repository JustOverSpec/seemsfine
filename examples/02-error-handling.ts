import { z } from 'zod'

import { FineServer, parseJson } from 'seemsfine'

const app = new FineServer()
const user = z.strictObject({ name: z.string().regex(/\S/) })

app.post('/users', async (c) => {
  const input = await parseJson(c, user)

  return c.json(input)
})

await app.open()

export default app
