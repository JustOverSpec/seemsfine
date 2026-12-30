import { expect, test } from 'bun:test'

import { setup } from '../../templates/shared/tests/setup.ts'
import { runScript } from '../run-script.ts'

test('setup refuses a configured SQLite file even after the environment changes', async () => {
  const path = `.runtime/${crypto.randomUUID()}.sqlite`

  runScript(
    `
      import assert from 'node:assert/strict'
      import { initializeConfig } from 'seemsfine/services'
      import { setup } from './templates/shared/tests/setup.ts'

      initializeConfig()
      process.env.FINE_SQLITE_PATH = ':memory:'
      await assert.rejects(setup(), /FINE_SQLITE_PATH=:memory:/)
    `,
    { FINE_SQLITE_PATH: path },
  )
  expect(await Bun.file(path).exists()).toBe(false)
})

test('setup rejects overlapping calls so tests cannot share a database', async () => {
  const first = setup()

  await expect(setup()).rejects.toThrow('serial')
  await first
})

test('the standalone starter tests run on a registered Multi tenant', () => {
  const result = Bun.spawnSync([process.execPath, 'test'], {
    cwd: `${import.meta.dir}/../../templates/shared`,
    env: { FINE_DEPLOYMENT_MODE: 'MULTI', FINE_DEPLOYMENT_DOMAIN: 'salon.example' },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
})
