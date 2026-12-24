import { expect, onTestFinished, test } from 'bun:test'

import { FineServer } from '#seemsfine'

test('Solo accepts any host without looking up a domain', async () => {
  const app = new FineServer({
    resolveDomain: () => {
      throw new Error('Unexpected lookup')
    },
  })

  app.get('/', (c) => c.json({ domain: c.get('domain') }))

  await app.open()
  onTestFinished(() => app.close())

  for (const url of ['/', 'https://outside.example/', 'https://blue.seemsfine.localhost/']) {
    expect(await (await app.request(url)).json()).toEqual({})
  }
})

test('Multi resolves domains before dispatching requests', () => {
  // The shared configuration is frozen on first access.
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
  const { default: app } = await import('../../examples/04-deployment-modes.ts')

  onTestFinished(() => app.close())
  expect(await (await app.request('/')).text()).toBe('Hello Solo!')
})
