import { expect, test } from 'bun:test'

import app from '../../examples/01-hello-world.ts'

test('the Hello World example serves plain text at GET /', async () => {
  const response = await app.request('/')

  expect(response.status).toBe(200)
  expect(await response.text()).toBe('Hello World!')
})
