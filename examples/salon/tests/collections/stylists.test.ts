import { expect, test } from 'bun:test'

import { setup } from '../setup.ts'

test.serial('creates a stylist and lists them in the salon', async () => {
  const { app, origin } = await setup()
  const url = `${origin}/stylists`
  const created = await app.request(url, {
    method: 'POST',
    body: JSON.stringify({ name: 'Alex' }),
  })

  expect(created.status).toBe(201)

  const list = await app.request(url)

  expect(await list.json()).toMatchObject({ data: [{ name: 'Alex' }] })
})

test.serial('lists no stylists in a new salon', async () => {
  const { app, origin } = await setup()
  const response = await app.request(`${origin}/stylists`)

  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ data: [] })
})
