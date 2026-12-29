import { expect, test } from 'bun:test'

test('the OpenAPI example prints an orders document without opening a database', () => {
  const result = Bun.spawnSync([process.execPath, '--no-env-file', 'examples/08-openapi.ts'], {
    // A directory cannot be opened as SQLite, so accidental server startup would break this offline export.
    env: { FINE_SQLITE_PATH: import.meta.dir },
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)
  const document = JSON.parse(result.stdout.toString())

  expect(document).toMatchObject({
    openapi: expect.stringMatching(/^3\.1\./),
    info: { title: 'Orders', version: '1.0.0' },
    paths: {
      '/orders': { get: expect.any(Object), post: expect.any(Object) },
      '/orders/{id}': { get: expect.any(Object), patch: expect.any(Object) },
    },
  })
  expect(document.paths['/orders/{id}']).not.toHaveProperty('delete')
})
