import { expect, test } from 'bun:test'

import { FineConfig } from 'seemsfine/config'

test('deployment defaults to Solo', () => {
  expect(new FineConfig({}).deploymentMode).toBe('SOLO')
})

test('unsupported deployment modes fail at startup', () => {
  expect(() => new FineConfig({ FINE_DEPLOYMENT_MODE: 'MULTI' })).toThrow('FINE_DEPLOYMENT_MODE')
})

test.each(['', '   ', ' SOLO '])('deployment trims whitespace and treats blanks as unset (%j)', (mode) => {
  expect(new FineConfig({ FINE_DEPLOYMENT_MODE: mode }).deploymentMode).toBe('SOLO')
})

test('loading the example rejects an unsupported environment before serving requests', () => {
  const result = Bun.spawnSync([process.execPath, '-e', "import '../../examples/01-hello-world.ts'"], {
    cwd: import.meta.dir,
    env: { ...process.env, FINE_DEPLOYMENT_MODE: 'INVALID' },
  })

  expect(result.exitCode).not.toBe(0)
  expect(result.stderr.toString()).toContain('FINE_DEPLOYMENT_MODE')
})
