import { expect, test } from 'bun:test'

import { FineConfig } from '#config'
import { ConfigurationError } from '#errors'
import { runScript } from '../run-script.ts'

test('deployment defaults to Solo', () => {
  expect(new FineConfig({}).deploymentMode).toBe('SOLO')
})

test('FineConfig reads the process environment when no argument is supplied', () => {
  const script = "import { FineConfig } from 'seemsfine'; console.log(new FineConfig().serverListenPort)"
  const result = runScript(script, { FINE_SERVER_LISTEN_PORT: '4100', FINE_SERVER_SILENT_STARTUP: 'false' })

  expect(result.stdout.trim()).toBe('4100')
  expect(result.stderr).toBe('')
})

test('the deployment domain defaults locally and normalizes configured hostnames', () => {
  expect(new FineConfig({}).deploymentDomain).toBe('seemsfine.localhost')
  expect(new FineConfig({ FINE_DEPLOYMENT_DOMAIN: ' Example.COM ' }).deploymentDomain).toBe('example.com')
})

test.each([
  ['FINE_OPENAPI_ENABLED', 'openApiEnabled'],
  ['FINE_MCP_ENABLED', 'mcpEnabled'],
] as const)('%s defaults on and accepts only explicit true or false settings', (variable, property) => {
  expect(new FineConfig({})[property]).toBe(true)
  expect(new FineConfig({ [variable]: 'false' })[property]).toBe(false)
  expect(new FineConfig({ [variable]: 'true' })[property]).toBe(true)
  expect(() => new FineConfig({ [variable]: 'TRUE' })).toThrow(variable)
  expect(() => new FineConfig({ [variable]: '1' })).toThrow(variable)
})

test('Multi is an explicit deployment mode', () => {
  expect(new FineConfig({ FINE_DEPLOYMENT_MODE: ' MULTI ' }).deploymentMode).toBe('MULTI')
})

test.each(['BASIC', 'ENV_ONLY', 'TENANT_ONLY', 'FULL', 'solo', 'multi'])('rejects unsupported mode %s', (mode) => {
  expect(() => new FineConfig({ FINE_DEPLOYMENT_MODE: mode })).toThrow(ConfigurationError)
  expect(() => new FineConfig({ FINE_DEPLOYMENT_MODE: mode })).toThrow('FINE_DEPLOYMENT_MODE')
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
  ['FINE_DEPLOYMENT_DOMAIN', 'http://example.com'],
  ['FINE_DEPLOYMENT_DOMAIN', 'example.com:3000'],
  ['FINE_DEPLOYMENT_DOMAIN', '-bad.example'],
  ['FINE_SERVER_SILENT_STARTUP', 'TRUE'],
  ['FINE_SERVER_SILENT_STARTUP', '1'],
  ['FINE_SERVER_LISTEN_IP', 'localhost'],
  ['FINE_SERVER_LISTEN_PORT', '0'],
  ['FINE_SERVER_LISTEN_PORT', '65536'],
  ['FINE_SERVER_LISTEN_PORT', '3000.5'],
  ['FINE_SERVER_LISTEN_PORT', 'not-a-number'],
])('invalid %s value %s fails at startup', (key, value) => {
  expect(() => new FineConfig({ [key]: value })).toThrow(key)
})

test.each([
  'FINE_DEPLOYMENT_DOMAIN',
  'FINE_DATASTORE_BACKEND',
  'FINE_DATASTORE_CONNECTION_ERROR_ACTION',
  'FINE_SERVER_LOG_LIBRARY',
  'FINE_SERVER_LOG_FORMAT',
  'FINE_SERVER_LOG_LEVEL',
])('invalid %s prevents application startup', (key) => {
  const result = Bun.spawnSync(
    [process.execPath, '--no-env-file', '-e', "import { FineServer } from 'seemsfine'; await new FineServer().open()"],
    {
      env: { FINE_SERVER_SILENT_STARTUP: 'false', [key]: 'invalid' },
    },
  )

  expect(result.exitCode).not.toBe(0)
  expect(result.stderr.toString()).toContain(`Invalid configuration: ${key}`)
  expect(result.stderr.toString()).not.toContain('Environment Variable')
  expect(result.stdout.toString()).toBe('')
})

test('explicit initialization shares one validated configuration across all public imports', () => {
  const script = [
    "import { config } from 'seemsfine/config'",
    "import { config as serverConfig, FineServer } from 'seemsfine'",
    "import { config as settings, initializeConfig } from 'seemsfine/services'",
    "import assert from 'node:assert/strict'",
    'new FineServer()',
    'assert.throws(() => config.deploymentMode, /initializeConfig/)',
    'initializeConfig()',
    'assert.equal(config, settings)',
    'assert.equal(config, serverConfig)',
    'assert.ok(Object.isFrozen(config))',
    'initializeConfig()',
    'void config.serverListenPort',
    'void serverConfig.deploymentMode',
  ].join('\n')
  const { stderr: table, stdout } = runScript(script, {
    FINE_SERVER_SILENT_STARTUP: 'false',
    FINE_DEPLOYMENT_MODE: '  ',
    FINE_SERVER_LISTEN_PORT: ' 08081 ',
    FINE_SERVER_LOG_LEVEL: 'silent',
  })

  expect(stdout).toBe('')
  expect(table.match(/Environment Variable\s+Value\s+Source/g)).toHaveLength(1)
  expect(table).toMatch(/FINE_SERVER_SILENT_STARTUP\s+false\s+environ/)
  expect(table).toMatch(/FINE_DEPLOYMENT_MODE\s+SOLO\s+default/)
  expect(table).toMatch(/FINE_SERVER_LISTEN_PORT\s+8081\s+environ/)
  expect(table).toMatch(/FINE_SERVER_LOG_LEVEL\s+silent\s+environ/)
})

test('startup is silent by default and parsing an explicit environment never prints a report', () => {
  const script = `
    import { FineConfig } from 'seemsfine/config'
    import { initializeConfig } from 'seemsfine/services'
    new FineConfig({ FINE_SERVER_SILENT_STARTUP: 'false' })
    initializeConfig()
  `
  const result = runScript(script, {})

  expect(result.stdout).toBe('')
  expect(result.stderr).toBe('')
})

test('the startup report wraps long IPv6 addresses within 80 columns', () => {
  const { stderr: table } = runScript("import { initializeConfig } from 'seemsfine/services'; initializeConfig()", {
    FINE_SERVER_SILENT_STARTUP: 'false',
    FINE_SERVER_LISTEN_IP: '2001:0db8:1234:5678:90ab:cdef:1234:5678',
  })

  expect(table).toContain(
    `${'FINE_SERVER_LISTEN_IP'.padEnd(39)} 2001:0db8:1234:5678:90ab:cdef:12 environ\n${' '.repeat(40)}34:5678\n`,
  )
  expect(table.split('\n').every((line) => Bun.stringWidth(line) <= 80)).toBe(true)
})

test('datastore connection failures respond by default and can opt into exit', () => {
  expect(new FineConfig({}).datastoreConnectionErrorAction).toBe('respond')
  expect(new FineConfig({ FINE_DATASTORE_CONNECTION_ERROR_ACTION: 'exit' }).datastoreConnectionErrorAction).toBe('exit')
})

test('the datastore defaults to SQLite and accepts a trimmed backend name', () => {
  expect(new FineConfig({}).datastoreBackend).toBe('sqlite')
  expect(new FineConfig({ FINE_DATASTORE_BACKEND: ' sqlite ' }).datastoreBackend).toBe('sqlite')
})

test('SQLite uses the local runtime directory unless a path is supplied', () => {
  expect(new FineConfig({}).sqlitePath).toBe('.runtime/seemsfine.sqlite')
  expect(new FineConfig({ FINE_SQLITE_PATH: '   ' }).sqlitePath).toBe('.runtime/seemsfine.sqlite')
  expect(new FineConfig({ FINE_SQLITE_PATH: ' :memory: ' }).sqlitePath).toBe(':memory:')
})

test('imports and server construction leave every service unavailable until explicit startup', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { FineServer } from 'seemsfine'
    import { config, log } from 'seemsfine/services'
    import 'seemsfine/config'
    import 'seemsfine/datastores'
    import 'seemsfine/middleware'
    import 'seemsfine/models'
    const app = new FineServer()
    app.get('/', c => c.text('not ready'))
    assert.equal((await app.request('/')).status, 503)
    assert.throws(() => config.serverListenPort, /initializeConfig/)
    assert.throws(() => app.config.deploymentMode, /initializeConfig/)
    assert.throws(() => log.info, /initializeLogger/)
  `
  // Invalid settings and a directory as the SQLite file expose any service that starts during import.
  const result = runScript(script, {
    FINE_DEPLOYMENT_MODE: 'invalid',
    FINE_SQLITE_PATH: import.meta.dir,
    FINE_SERVER_SILENT_STARTUP: 'false',
  })

  expect(result.stderr).toBe('')
  expect(result.stdout).toBe('')
})

test('opening validates all settings, retries after failure and freezes one successful snapshot', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { ConfigurationError, FineConfig, FineServer } from 'seemsfine'
    import { config, initializeConfig } from 'seemsfine/services'
    assert.throws(initializeConfig, ConfigurationError)
    const app = new FineServer()
    await assert.rejects(app.open(), ConfigurationError)
    assert.throws(() => config.serverListenIp, /initializeConfig/)
    process.env.FINE_SERVER_LISTEN_PORT = '4100'
    await app.open()
    assert.equal(config.serverListenIp, '0.0.0.0')
    process.env.FINE_SERVER_LISTEN_PORT = '4200'
    initializeConfig()
    assert.equal(config.serverListenPort, 4100)
    assert.deepEqual(Object.keys(config), Object.keys(new FineConfig({})))
    assert.equal(app.config, config)
    assert.equal(app.port, 4100)
    await app.close()
  `
  const result = runScript(script, {
    FINE_SERVER_LISTEN_PORT: 'invalid',
    FINE_SERVER_SILENT_STARTUP: 'false',
    FINE_SQLITE_PATH: ':memory:',
  })

  expect(result.stderr.match(/Environment Variable\s+Value\s+Source/g)).toHaveLength(1)
})
