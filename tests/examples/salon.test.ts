import { test } from 'bun:test'

import { runScript } from '../run-script.ts'

/** Each scenario gets fresh server settings and its own disposable database. */
function scenario(name: keyof typeof import('./salon.ts'), mode: 'SOLO' | 'MULTI' = 'SOLO') {
  runScript(
    `import app from './examples/salon/app.ts'
     import { ${name} } from './tests/examples/salon.ts'
     try { await ${name}(app) } finally { await app.close() }`,
    {
      FINE_DEPLOYMENT_MODE: mode,
      FINE_DEPLOYMENT_DOMAIN: 'example.com',
      FINE_SQLITE_PATH: ':memory:',
      FINE_MCP_ENABLED: 'false',
    },
  )
}

test('salons manage stylists and services', () => scenario('catalog'))
test('salons can only read and cancel their own bookings', () => scenario('isolation', 'MULTI'))
test('internal references stay private and server controlled', () => scenario('privacy'))
test('booking reserves only the chosen stylist and hour', () => scenario('availability'))
test('changing service cannot double book a stylist', () => scenario('conflict'))
test('cancellation preserves history and frees the slot', () => scenario('cancel'))
test('customers may only book and then cancel', () => scenario('transitions'))
test('availability and booking accept only UTC hours', () => scenario('grid'))
test('the local server listens on loopback', () => scenario('local'))
