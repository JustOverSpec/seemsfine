import { expect, test } from 'bun:test'
import { z } from 'zod'

import type { NamedResourceModel } from 'seemsfine/models'
import { Collection, FineServer } from 'seemsfine'
import { Controller } from 'seemsfine/controllers'
import { NamedResource } from 'seemsfine/models'

import { runScript } from '../run-script.ts'

const Account = NamedResource.extend({
  password: z.string(),
  email: z.email(),
}).refine((account) => account.password !== account.name)

type Account = z.infer<typeof Account> // Type of a validated account record.
type AccountModel = typeof Account // Type of the Zod schema used to define a collection.

test('a collection derives strict writable fields and a public output shape from a refined resource', () => {
  const accounts = new Collection({ name: 'accounts', schema: Account })
  const input: Pick<Account, 'name' | 'password' | 'email'> = {
    name: 'Bob',
    password: 'private',
    email: 'bob@example.com',
  }

  expect(accounts.schema).toBe(Account)
  expect(accounts.path).toBe('/accounts')
  expect(accounts.controller).toBeInstanceOf(Controller)
  expect(accounts.controller.collection).toBe(accounts)
  expect(accounts.createInputValidator.parse(input)).toEqual({ ...input, enabled: true })
  expect(accounts.createInputValidator.safeParse({ ...input, id: 'mine' }).success).toBe(false)
  expect(accounts.updateInputValidator.parse({ name: 'Bill' })).toEqual({ name: 'Bill' })
  expect(accounts.updateInputValidator.safeParse({ tenantId: 'blue' }).success).toBe(false)
  expect([...accounts.visibleFields]).toEqual([
    'id',
    'enabled',
    'createdAt',
    'updatedAt',
    'name',
    'description',
    'email',
  ])
})

test('each controller sees its own visible model fields during construction', () => {
  class AccountController extends Controller<AccountModel> {
    static readonly omit = ['email'] as const
    readonly visible = this.collection.visibleFields
  }
  const accounts = new Collection({ name: 'accounts', schema: Account, controller: AccountController })
  const staff = new Collection({ name: 'staff', schema: Account, controller: AccountController })

  expect(accounts.controller).toBeInstanceOf(AccountController)
  expect(accounts.controller).not.toBe(staff.controller)
  expect(accounts.controller.collection).toBe(accounts)
  expect(staff.controller.collection).toBe(staff)
  expect(accounts.controller).toHaveProperty('visible', accounts.visibleFields)
  expect([...accounts.visibleFields]).toEqual(['id', 'enabled', 'createdAt', 'updatedAt', 'name', 'description'])
  // @ts-expect-error Collections accept a class so a controller instance cannot be shared.
  expect(() => new Collection({ name: 'others', schema: Account, controller: accounts.controller })).toThrow(TypeError)
})

test('models cannot declare the tenant field owned by the datastore', () => {
  const schema = Account.extend({ tenantId: z.string() })

  expect(() => new Collection({ name: 'reserved', schema })).toThrow('tenantId')
})

test('collection paths are literal and cannot shadow another collection or item', () => {
  const app = new FineServer()

  /** Register each candidate alongside accounts to catch paths that would shadow its routes. */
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
  const app = new FineServer()

  expect(app.register(new Collection({ name: 'accounts', schema: Account }))).toBeUndefined()
  expect(app).not.toHaveProperty('resource')
})

test('descriptions expose query fields, unique constraints and explicit permission for permanent deletion', async () => {
  const app = new FineServer()

  app.register(new Collection({ name: 'accounts', schema: Account }))
  app.register(new Collection({ name: 'sessions', schema: NamedResource, deletable: true }))
  const { collections } = await app.describe()

  expect(collections[0]).toMatchObject({
    deletable: false,
    queryFields: { name: 'string', email: 'string' },
    uniqueConstraints: [],
  })
  expect(collections[0]?.output.properties).toMatchObject({
    id: { readOnly: true },
    createdAt: { readOnly: true },
    updatedAt: { readOnly: true },
  })
  expect(collections[0]?.create.properties?.enabled).toMatchObject({ type: 'boolean' })
  expect(collections[1]?.deletable).toBe(true)
})

test('startup rejects protected controller fields even with OpenAPI disabled', () => {
  runScript(
    `
    import assert from 'node:assert/strict'
    import { z } from 'zod'
    import { Collection, FineServer } from 'seemsfine'
    import { Controller } from 'seemsfine/controllers'
    import { NamedResource } from 'seemsfine/models'

    for (const [field, reason] of [['id', 'read-only'], ['tenantId', 'reserved tenant']]) {
      class Accounts extends Controller {
        static readonly createInput = z.object({ [field]: z.uuid().optional() })
      }
      const app = new FineServer()

      app.register(new Collection({ name: 'accounts', schema: NamedResource, controller: Accounts }))
      const message = "Accounts.createInput cannot include the " + reason + " field '" + field + "'."
      await assert.rejects(app.open(), new TypeError(message))
    }
    `,
    { FINE_OPENAPI_ENABLED: 'false', FINE_SQLITE_PATH: ':memory:' },
  )
})

test('offline descriptions reject an update schema that takes its parent ID from the body', async () => {
  class Accounts extends Controller<AccountModel> {
    static readonly updateInput = z.object({ shopId: z.uuid().optional() })
  }
  const app = new FineServer()
  const shops = new Collection({ name: 'shops', schema: NamedResource })

  app.register(shops)
  app.register(new Collection({ name: 'accounts', schema: Account, parent: shops, controller: Accounts }))
  await expect(app.describe()).rejects.toThrow(
    new TypeError("Accounts.updateInput cannot include the parent route field 'shopId'."),
  )
})

test('strict controller inputs retain their object metadata in application descriptions', async () => {
  class Accounts extends Controller<AccountModel> {
    static readonly createInput = NamedResource.pick({ name: true }).describe('Create an account')
    static readonly updateInput = z.object({ name: z.string() }).meta({
      id: 'accountRename',
      description: 'Rename an account',
      examples: [{ name: 'Bea' }],
    })
  }
  const app = new FineServer()

  app.register(new Collection({ name: 'accounts', schema: Account, controller: Accounts }))
  const [account] = (await app.describe()).collections

  expect(account?.create).toMatchObject({ description: 'Create an account', additionalProperties: false })
  expect(account?.update).toMatchObject({
    description: 'Rename an account',
    examples: [{ name: 'Bea' }],
    additionalProperties: false,
  })
})

test('collection inspection rejects nested conversions in validators declared later', async () => {
  const app = new FineServer()
  const schema = NamedResource.extend({
    items: z.lazy(() => z.array(item)),
  })

  app.register(new Collection({ name: 'orders', schema }))
  const item = z.object({ price: z.string().transform(Number).optional() })

  await expect(app.describe()).rejects.toThrow('orders')
})

test.each([
  ['coercion', z.coerce.number()],
  ['preprocessing', z.preprocess(Number, z.number())],
  ['fallback', z.number().catch(0)],
  ['conversion to success flag', z.success(z.number())],
  ['codec', z.codec(z.string(), z.number(), { decode: Number, encode: String })],
  ['numeric overwrite', z.number().overwrite((value) => value * 2)],
  ['trimming', z.string().trim()],
  ['lowercasing', z.string().toLowerCase()],
  ['lowercasing a record key', z.record(z.union([z.string().toLowerCase(), z.literal('other')]), z.number())],
  ['uppercasing', z.string().toUpperCase()],
  ['Unicode normalization', z.string().normalize()],
  ['URL normalization', z.url({ normalize: true })],
  ['a URL normalization check', z.string().url({ normalize: true })],
  ['a nested overwrite', z.lazy(() => z.array(z.object({ code: z.string().overwrite((value) => `${value}!`) })))],
] as const)('startup rejects %s before accepting writes', async (_, amount) => {
  const app = new FineServer()
  const schema = NamedResource.extend({ amount })

  app.register(new Collection({ name: 'orders', schema }))
  try {
    await expect(app.open()).rejects.toThrow('orders')
  } finally {
    await app.close()
  }
})

test.each(['createInput', 'updateInput'])('%s cannot convert submitted values', async (option) => {
  const app = new FineServer()
  const validator = z.object({ name: z.string().transform((name) => name.slice(2)) })

  class Accounts extends Controller<AccountModel> {
    static readonly createInput = option === 'createInput' ? validator : undefined
    static readonly updateInput = option === 'updateInput' ? validator : undefined
  }

  app.register(new Collection({ name: 'accounts', schema: Account, controller: Accounts }))
  await expect(app.describe()).rejects.toThrow('accounts')
})

test('startup catches transformations even on a read-only controller field', async () => {
  class Accounts extends Controller<AccountModel> {
    static readonly createInput = z.object({ id: z.string().trim() })
  }
  const app = new FineServer()

  app.register(new Collection({ name: 'accounts', schema: Account, controller: Accounts }))
  await expect(app.open()).rejects.toThrow('accounts')
})

test('collections reserve the resource enabled field for a consistent lifecycle', () => {
  const missing = NamedResource.omit({ enabled: true })
  const replaced = NamedResource.extend({ enabled: z.boolean().default(false) })

  for (const schema of [missing, replaced]) {
    // Bypass the type check to verify that JavaScript callers cannot remove or redefine enabled.
    expect(() => new Collection({ name: 'items', schema: schema as NamedResourceModel })).toThrow('enabled')
  }
})
