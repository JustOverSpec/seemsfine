import { expect, test } from 'bun:test'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { Resource } from 'seemsfine/models'

const Account = Resource.extend({
  password: z.string(),
  email: z.email(),
}).refine((account) => account.password !== account.name)

test('a collection derives strict writable fields and a public output shape from a refined resource', () => {
  const accounts = new Collection({ name: 'accounts', schema: Account })
  const input = { name: 'Bob', password: 'private', email: 'bob@example.com' }

  expect(accounts.schema).toBe(Account)
  expect(accounts.path).toBe('/accounts')
  expect(accounts.controller).toBeInstanceOf(Controller)
  expect(accounts.createInputValidator.parse(input)).toEqual(input)
  expect(accounts.createInputValidator.safeParse({ ...input, id: 'mine' }).success).toBe(false)
  expect(accounts.updateInputValidator.parse({ name: 'Bill' })).toEqual({ name: 'Bill' })
  expect(accounts.updateInputValidator.safeParse({ tenantId: 'blue' }).success).toBe(false)
  expect(Object.keys(accounts.outputValidator.shape)).toEqual([
    'id',
    'name',
    'description',
    'createdAt',
    'updatedAt',
    'email',
  ])
})

test('collection paths are literal and cannot shadow another collection or item', () => {
  const app = new FineServer()

  /** Try to mount another collection at the supplied path. */
  const at = (path: string) => app.resource(new Collection({ name: 'users', schema: Account, path }))

  app.resource(new Collection({ name: 'accounts', schema: Account, path: '/api/accounts' }))

  for (const path of [
    'users',
    '/',
    '/:id',
    '/a*',
    '/a/',
    '/a//b',
    '/..',
    '/api/accounts',
    '/api/accounts/latest',
    '/api',
  ]) {
    expect(() => at(path)).toThrow(TypeError)
  }
})

test('collection policies infer the application domain', () => {
  const app = new FineServer({ resolveDomain: (hostname) => ({ hostname, tenantId: 'blue', region: 'us' }) })
  const accounts = new Collection({ name: 'accounts', schema: Account })

  app.resource(accounts, { authorize: (c) => c.var.domain?.region === 'us' })
})
