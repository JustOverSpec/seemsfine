import app from './src/app.ts'

// Keep the checkout demo local even when the shell has shared deployment settings.
process.env.FINE_SERVER_LISTEN_IP = '127.0.0.1'
await app.open()

export default app
