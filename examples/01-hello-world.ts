import { FineServer } from 'seemsfine'

const app = new FineServer()

app.get('/', (context) => context.text('Hello World!'))

export default app
