import { expect, test } from 'bun:test'
import { z } from 'zod'

import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { NamedResource } from 'seemsfine/models'

const Account = NamedResource.extend({
  password: z.string(),
  email: z.email(),
}).refine((account) => account.password !== account.name)

test('a collection derives strict writable fields and a public output shape from a refined resource', () => {
  const accounts = new Collection({ name: 'accounts', schema: Account })
  const input = { name: 'Bob', password: 'private', email: 'bob@example.com' }

  expect(accounts.schema).toBe(Account)
  expect(accounts.path).toBe('/accounts')
  expect(accounts.controller).toBeInstanceOf(Controller)
  expect(accounts.controller.collection).toBe(accounts)
  expect(accounts.createInputValidator.parse(input)).toEqual(input)
  expect(accounts.createInputValidator.safeParse({ ...input, id: 'mine' }).success).toBe(false)
  expect(accounts.updateInputValidator.parse({ name: 'Bill' })).toEqual({ name: 'Bill' })
  expect(accounts.updateInputValidator.safeParse({ tenantId: 'blue' }).success).toBe(false)
  expect(Object.keys(accounts.outputValidator.shape)).toEqual([
    'id',
    'createdAt',
    'updatedAt',
    'name',
    'description',
    'email',
  ])
})

test('each collection constructs its own controller with the configured validators', () => {
  class AccountController extends Controller<typeof Account> {
    readonly output = this.collection.outputValidator
  }
  const accounts = new Collection({ name: 'accounts', schema: Account, controller: AccountController })
  const staff = new Collection({ name: 'staff', schema: Account, controller: AccountController })

  expect(accounts.controller).toBeInstanceOf(AccountController)
  expect(accounts.controller).not.toBe(staff.controller)
  expect(accounts.controller.collection).toBe(accounts)
  expect(staff.controller.collection).toBe(staff)
  expect(accounts.controller).toHaveProperty('output', accounts.outputValidator)
  // @ts-expect-error Collections accept a class so a controller instance cannot be shared.
  expect(() => new Collection({ name: 'others', schema: Account, controller: accounts.controller })).toThrow(TypeError)
})

test('models cannot declare the tenant field owned by the datastore', () => {
  const schema = Account.extend({ tenantId: z.string() })

  expect(() => new Collection({ name: 'reserved', schema })).toThrow('tenantId')
})

test('collection paths are literal and cannot shadow another collection or item', () => {
  const app = new FineServer()

  /** Try to mount another collection at the supplied path. */
  const at = (path: string) => app.register(new Collection({ name: 'users', schema: Account, path }))

  app.register(new Collection({ name: 'accounts', schema: Account, path: '/api/accounts' }))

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

test('registration exposes no direct resource handle', () => {
  expect(new FineServer()).not.toHaveProperty('resource')
})

test('collection policies infer the application domain', () => {
  const app = new FineServer({ resolveDomain: (hostname) => ({ hostname, tenantId: 'blue', region: 'us' }) })
  const accounts = new Collection({ name: 'accounts', schema: Account })
  const result = app.register(accounts, { authorize: (c) => c.var.domain?.region === 'us' })

  expect(result).toBeUndefined()
})
