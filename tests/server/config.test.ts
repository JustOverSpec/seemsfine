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

test('the server listens on all IPv4 interfaces and port 3000 by default', () => {
  const config = new FineConfig({})

  expect(config.serverListenIp).toBe('0.0.0.0')
  expect(config.serverListenPort).toBe(3000)
})

test.each(['127.0.0.1', '::1'])('the server accepts %s and a numeric port override', (ip) => {
  const config = new FineConfig({ FINE_SERVER_LISTEN_IP: ip, FINE_SERVER_LISTEN_PORT: ' 8081 ' })

  expect(config.serverListenIp).toBe(ip)
  expect(config.serverListenPort).toBe(8081)
})

test.each([
  ['FINE_SERVER_LISTEN_IP', 'localhost'],
  ['FINE_SERVER_LISTEN_PORT', '0'],
  ['FINE_SERVER_LISTEN_PORT', '65536'],
  ['FINE_SERVER_LISTEN_PORT', '3000.5'],
  ['FINE_SERVER_LISTEN_PORT', 'not-a-number'],
])('invalid %s value %s fails at startup', (key, value) => {
  expect(() => new FineConfig({ [key]: value })).toThrow(key)
})

test.each(['FINE_SERVER_LOG_LIBRARY', 'FINE_SERVER_LOG_FORMAT', 'FINE_SERVER_LOG_LEVEL'])(
  'invalid %s prevents application startup',
  (key) => {
    const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', "import 'seemsfine'"], {
      env: { [key]: 'invalid' },
    })

    expect(result.exitCode).not.toBe(0)
    expect(result.stderr.toString()).toContain(`Invalid configuration: ${key}`)
    expect(result.stdout.toString()).toBe('')
  },
)
