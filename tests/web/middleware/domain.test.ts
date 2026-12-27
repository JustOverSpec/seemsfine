import { expect, onTestFinished, test } from 'bun:test'

import { FineServer } from '#server'

test('Solo accepts any host without looking up a domain', async () => {
  const app = new FineServer()

  app.get('/', (c) => c.json({ tenant: c.var.tenant }))

  await app.open()
  onTestFinished(() => app.close())

  for (const url of ['/', 'https://outside.example/', 'https://blue.seemsfine.localhost/']) {
    expect(await (await app.request(url)).json()).toEqual({})
  }
})

test('Multi resolves domains before dispatching requests', () => {
  // Run Multi in a fresh process because the shared configuration is frozen at initialization.
  const result = Bun.spawnSync([process.execPath, '--no-env-file', `${import.meta.dir}/fixtures/multi.ts`], {
    env: {
      FINE_SQLITE_PATH: ':memory:',
      FINE_DEPLOYMENT_MODE: 'MULTI',
      FINE_DEPLOYMENT_DOMAIN: 'Test.Example',
      FINE_SERVER_LOG_LEVEL: 'silent',
    },
  })

  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
})

test('the deployment example serves the implicit Solo domain', async () => {
  const { default: app } = await import('../../../examples/04-deployment-modes.ts')
  const datastore = app.datastore

  onTestFinished(async () => {
    await app.close()
    await datastore.close()
  })
  expect(await (await app.request('/')).text()).toBe('Hello Solo!')
})
