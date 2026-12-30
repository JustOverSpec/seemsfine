import { FineServer } from 'seemsfine'

import { stylists } from './collections/stylists.ts'

const app = new FineServer()

app.register(stylists)

if (import.meta.main) await app.open()

export default app
