import { FineServer } from 'seemsfine'

const app = new FineServer()

app.get('/', (context) => context.text('Hello World!'))

await app.open()

export default app
