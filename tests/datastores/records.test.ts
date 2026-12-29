import { afterEach, beforeEach, expect, test } from 'bun:test'

import type { Datastore, DatastoreOperations, DatastoreScope } from 'seemsfine/datastores'

import { DatastoreRecord, openDatastore } from '#datastores'
import { ConnectionError, InputValidationError } from '#errors'
import { config, initializeConfig } from '#services'

initializeConfig()

// An inherited environment variable overrides .env.test. Never run destructive fixtures on a real database.
if (config.sqlitePath !== ':memory:') throw new Error('Record tests require FINE_SQLITE_PATH=:memory:')

let store: Datastore
let solo: DatastoreOperations
let blue: DatastoreOperations
let green: DatastoreOperations

beforeEach(async () => {
  store = await openDatastore()
  solo = store.getScopedOperations({ solo: true })
  blue = store.getScopedOperations({ tenantId: 'blue' })
  green = store.getScopedOperations({ tenantId: 'green' })
})

afterEach(() => store.close())

test('record access requires an explicit Solo, deployment or tenant scope', () => {
  expect(store.getScopedOperations({ solo: true })).toBeDefined()
  expect(store.getScopedOperations({ tenantId: 'blue' })).toBeDefined()
  expect(store).not.toHaveProperty('get')

  for (const invalid of [
    undefined,
    null,
    {},
    { solo: false },
    { deployment: false },
    { deployment: true, solo: true },
    { deployment: true, tenantId: 'blue' },
    { tenantId: 'blue', solo: true },
    { tenantId: 1 },
    { tenantId: '' },
    { tenantId: '  ' },
    { tenantId: '\0' },
    { tenantId: '\ud800' },
  ]) {
    expect(() => store.getScopedOperations(invalid as DatastoreScope)).toThrow(TypeError)
  }
})

test('deployment records never overlap Solo or a tenant named deployment', async () => {
  const deployment = store.getScopedOperations({ deployment: true })
  const tenant = store.getScopedOperations({ tenantId: 'deployment' })
  const registration = { id: 'blue', domain: 'blue.example.com' }

  await deployment.create('tenants', registration)
  expect(await deployment.get('tenants', 'blue')).toEqual(registration)
  expect(await tenant.get('tenants', 'blue')).toBeNull()
  expect(await solo.get('tenants', 'blue')).toBeNull()
})

test('deleting a tenant requires its owner to be empty across all collections', async () => {
  const deployment = store.getScopedOperations({ deployment: true })
  const registration = { id: 'blue', domain: 'blue.example.com' }

  await deployment.create('tenants', registration)
  await blue.create('retired-collection', { id: 'record' })
  await green.create('retired-collection', { id: 'record' })
  await expect(deployment.delete('tenants', 'blue')).rejects.toMatchObject({
    name: 'ConstraintViolationError',
    status: 409,
  })
  expect(await deployment.get('tenants', 'blue')).toEqual(registration)
  expect(await blue.delete('retired-collection', 'record')).toBeTrue()
  expect(await deployment.delete('tenants', 'blue')).toBeTrue()
  expect(await deployment.delete('tenants', 'blue')).toBeFalse()
  expect(await green.get('retired-collection', 'record')).toEqual({ id: 'record' })
})

test('a scope captures its tenant and isolates IDs by owner and collection', async () => {
  const owner = { tenantId: 'blue' }
  const captured = store.getScopedOperations(owner)
  const note = { id: 'same', tags: [null, 'abc'], data: { count: 0, active: true } }

  owner.tenantId = 'green'
  await captured.create('notes', note)
  expect(await store.getScopedOperations({ tenantId: 'blue' }).get('notes', 'same')).toEqual(note)
  expect(await green.get('notes', 'same')).toBeNull()
  expect(await solo.get('notes', 'same')).toBeNull()
  expect(await captured.get('archive', 'same')).toBeNull()
  await green.create('notes', { id: 'same', value: 1 })
  await solo.create('notes', { id: 'same', value: 2 })
  await captured.create('archive', { id: 'same', value: 3 })
  await expect(captured.create('notes', note)).rejects.toMatchObject({
    name: 'UniqueViolationError',
    status: 409,
    detail: 'id',
  })
  expect(await captured.get('notes', 'same')).toEqual(note)
})

test('a batch returns each requested record once within its collection and owner', async () => {
  const first = { id: 'same', label: 'blue' }
  const second = { id: 'a"b', tags: ['special'] }

  await blue.create('notes', first)
  await blue.create('notes', second)
  await blue.create('notes', { id: 'unused' })
  await green.create('notes', { id: 'same', label: 'green' })
  await green.create('notes', { id: 'other' })
  await blue.create('archive', { id: 'archived' })
  const batch = await blue.getByIds('notes', ['other', first.id, second.id, first.id, 'archived', 'missing'])

  expect(batch.size).toBe(2)
  expect(batch.get(first.id)).toEqual(first)
  expect(batch.get(second.id)).toEqual(second)
  expect(await blue.getByIds('notes', [])).toEqual(new Map())
})

test('batch reads validate each ID and bind only those IDs, even if the array defines toJSON', async () => {
  // Substitute a different ID during serialization to catch queries that trust the array’s JSON representation.
  const ids = Object.assign(['requested'], { toJSON: () => ['other'] })

  await solo.create('notes', { id: 'requested' })
  await solo.create('notes', { id: 'other' })
  expect([...(await solo.getByIds('notes', ids)).keys()]).toEqual(['requested'])

  for (const invalid of [[''], ['a', ' '], ['b\0'], ['\ud800'], [1], Array<string>(1), 'a']) {
    await expect(solo.getByIds('notes', invalid as string[])).rejects.toBeInstanceOf(TypeError)
  }
})

test('detached operations retain the original scope even with a different receiver', async () => {
  const { getScopedOperations } = store
  const bound = getScopedOperations({ tenantId: 'blue' })
  const { create, get } = bound
  const note = { id: 'a' }

  await create.call(green, 'notes', note)
  expect(await get('notes', 'a')).toEqual(note)
  expect(await green.get('notes', 'a')).toBeNull()
})

test('invalid, non-JSON or ownership-bearing records are refused before storage', async () => {
  const cycle: Record<string, unknown> = {}

  cycle.self = cycle

  for (const invalid of [
    { id: 'a', tenantId: 'blue' },
    { id: 'a', value: undefined },
    { id: 'a', value: NaN },
    { id: 'a', value: new Date() },
    { id: 'a', cycle },
    {},
    { id: '' },
  ]) {
    await expect(solo.create('notes', invalid as DatastoreRecord)).rejects.toBeInstanceOf(InputValidationError)
  }

  expect(await solo.get('notes', 'a')).toBeNull()
})

test('literal __proto__ fields are preserved and validated at every depth', async () => {
  const record = { id: 'a', ['__proto__']: { nested: true }, tags: [{ ['__proto__']: 'value' }] }

  expect(DatastoreRecord.parse(record)).toEqual(record)
  await solo.create('notes', record)
  expect(await solo.get('notes', 'a')).toEqual(record)

  const invalidRecords: unknown[] = [
    { id: 'b', ['__proto__']: NaN },
    { id: 'b', tags: [{ ['__proto__']: undefined }] },
  ]

  for (const invalid of invalidRecords) {
    expect(DatastoreRecord.safeParse(invalid).success).toBe(false)
    await expect(solo.create('notes', invalid as DatastoreRecord)).rejects.toBeInstanceOf(InputValidationError)
  }

  expect(await solo.get('notes', 'b')).toBeNull()
})

test('replacement compares the complete expected record within the selected owner and collection', async () => {
  const original = { id: 'a', data: { tags: ['one', null] } }
  const next = { id: 'a', title: 'Revised' }

  await blue.create('notes', original)
  expect(await green.update('notes', next, original)).toBe(false)
  expect(await blue.update('archive', next, original)).toBe(false)
  expect(await blue.update('notes', next, { id: 'a' })).toBe(false)
  expect(await blue.update('notes', next, original)).toBe(true)
  expect(await blue.update('notes', original, original)).toBe(false)
  await expect(blue.update('notes', { ...next, tenantId: 'green' }, next)).rejects.toBeInstanceOf(InputValidationError)
  // @ts-expect-error Omit the expected record to check that JavaScript cannot bypass stale-write protection.
  await expect(blue.update('notes', original)).rejects.toBeInstanceOf(InputValidationError)
  expect(await blue.get('notes', 'a')).toEqual(next)
})

test('delete reports absence without touching a different tenant or collection', async () => {
  const note = { id: 'a' }

  await blue.create('notes', note)
  await blue.create('archive', note)
  expect(await green.delete('notes', 'a')).toBe(false)
  expect(await blue.delete('notes', 'a')).toBe(true)
  expect(await blue.delete('notes', 'a')).toBe(false)
  expect(await blue.get('notes', 'a')).toBeNull()
  expect(await blue.get('archive', 'a')).toEqual(note)
})

const page = { offset: 0, limit: 10 }

test('pages count only this owner’s collection and keep insertion order across updates', async () => {
  const first = { id: 'z' }
  const second = { id: 'a' }
  const updated = { id: 'z', done: true }

  await blue.create('notes', first)
  await blue.create('notes', second)
  await blue.create('archive', first)
  await green.create('notes', second)
  await blue.update('notes', updated, first)
  expect(await blue.list('notes', page)).toEqual({ records: [updated, second], total: 2 })
  expect(await blue.list('notes', { offset: 1, limit: 1 })).toEqual({ records: [second], total: 2 })
  expect(await blue.list('notes', { offset: 2, limit: 2 })).toEqual({ records: [], total: 2 })
  expect(await green.list('notes', page)).toEqual({ records: [second], total: 1 })

  for (const invalid of [
    { offset: -1, limit: 1 },
    { offset: 0.5, limit: 1 },
    { offset: 0, limit: 0 },
    { offset: 0, limit: -1 },
  ]) {
    await expect(blue.list('notes', invalid)).rejects.toBeInstanceOf(InputValidationError)
  }
})

test('filters require every top-level value to match by JSON type and value', async () => {
  const values = [5, '5', true, 1, false, 0, 'null', 'open', 'Open', 'a\0b', 1234567890123456800]
  const records = values.map((code, index) => ({ id: String(index), code, active: true }))

  for (const record of records) await solo.create('notes', record)

  await solo.create('notes', { id: 'null', code: null, active: true })
  await solo.create('notes', { id: 'inactive', code: 5, active: false })

  for (const record of records) {
    const filters = [
      { field: 'code', value: record.code },
      { field: 'active', value: true },
    ]

    expect(await solo.list('notes', { ...page, filters })).toEqual({ records: [record], total: 1 })
  }
})

test('multi-field sort treats nulls as lowest and keeps insertion order for ties', async () => {
  const records: DatastoreRecord[] = [
    { id: 'z', active: true, title: '😀' },
    { id: 'a', active: true, title: '😀' },
    { id: 'b', active: false, title: 'A' },
    { id: 'c', active: true, title: '\uffee' },
    { id: 'd', active: null },
    { id: 'e' },
  ]
  const sort = [
    { field: 'active', descending: false },
    { field: 'title', descending: true },
  ]

  for (const record of records) await solo.create('notes', record)

  const result = await solo.list('notes', { ...page, sort })

  expect(result.records.map(({ id }) => id)).toEqual(['d', 'e', 'b', 'z', 'a', 'c'])
  expect(await solo.list('notes', { offset: 4, limit: 1, sort })).toEqual({
    records: [{ id: 'a', active: true, title: '😀' }],
    total: 6,
  })
})

test('unique fields compare exact JSON within each collection and owner and exempt null or missing values', async () => {
  const codes = [5, '5', 1, true, false, 0, 'Open', 'open', 'null', { value: 1 }, ['x'], 'a\0b']

  await expect(store.enforceUnique('notes', ['code'])).resolves.toBeUndefined()

  for (const [i, code] of codes.entries()) {
    const record = { id: String(i), code }

    await blue.create('notes', record)
    await green.create('notes', record)
    await solo.create('notes', record)
    await blue.create('archive', record)
    await expect(blue.create('notes', { id: 'other', code })).rejects.toMatchObject({
      name: 'UniqueViolationError',
      status: 409,
      detail: 'code',
    })
  }

  for (const id of ['one', 'two']) {
    await blue.create('notes', { id })
    await blue.create('notes', { id: `${id}-null`, code: null })
  }
})

test('unique updates fail atomically, and deletion releases the value', async () => {
  const original = { id: 'a', code: 'first' }
  const next = { id: 'a', code: 'second' }

  await store.enforceUnique('notes', ['code'])
  await blue.create('notes', original)
  await blue.create('notes', { id: 'b', code: 'second' })
  await expect(blue.update('notes', next, original)).rejects.toMatchObject({
    name: 'UniqueViolationError',
    detail: 'code',
  })
  expect(await blue.get('notes', 'a')).toEqual(original)
  await blue.delete('notes', 'b')
  expect(await blue.update('notes', next, original)).toBe(true)
})

test('registration replaces the entire rule set or preserves it on conflict', async () => {
  await store.enforceUnique('notes', ['code'])
  await solo.create('notes', { id: 'a', code: 'one', title: 'same' })
  await solo.create('notes', { id: 'b', code: 'two', title: 'same' })
  await expect(store.enforceUnique('notes', ['other', 'title'])).rejects.toMatchObject({
    name: 'UniqueViolationError',
    detail: 'title',
  })
  await expect(solo.create('notes', { id: 'c', code: 'one' })).rejects.toMatchObject({ detail: 'code' })
  await solo.create('notes', { id: 'd', other: 2 })
  await solo.create('notes', { id: 'e', other: 2 })
  await store.enforceUnique('notes', [])
  await solo.create('notes', { id: 'c', code: 'one' })
})

test('a custom JSON encoding or inherited ID cannot change stored identity', async () => {
  // Replace the identity during serialization to catch writes that validate one ID and store another.
  const disguised = Object.defineProperty({ id: 'a' }, 'toJSON', { value: () => ({ id: 'b', tenantId: 'green' }) })

  let reads = 0
  // Invalidate the ID after its first read to catch writes that read the property again after validation.
  const changing = Object.defineProperty({}, 'id', { enumerable: true, get: () => (++reads === 1 ? 'a' : '') })

  for (const record of [disguised, changing, Object.create({ id: 'a' })]) {
    await expect(solo.create('notes', record)).rejects.toBeInstanceOf(InputValidationError)
  }

  expect(await solo.get('notes', 'a')).toBeNull()
})

test('closed connections reject scoped operations with ConnectionError', async () => {
  await store.close()
  await expect(solo.get('notes', 'a')).rejects.toBeInstanceOf(ConnectionError)
  await expect(solo.getByIds('notes', [])).rejects.toBeInstanceOf(ConnectionError)
  await expect(solo.create('notes', { id: 'b' })).rejects.toBeInstanceOf(ConnectionError)
  await expect(store.enforceUnique('notes', [])).rejects.toBeInstanceOf(ConnectionError)
})

test.each(["it's", "') OR 1=1 --", '%', '$', 'a.b', 'a[0]', 'a"."b', 'a\\b', '__proto__', 'constructor'])(
  'field and collection names remain literal for %s',
  async (field) => {
    const record = { id: 'one', [field]: '%' }
    const filters = [{ field, value: '%' }]

    await store.enforceUnique(field, [field])
    await solo.create(field, { id: 'decoy', a: { b: '%' } })
    await solo.create(field, record)
    expect(await solo.list(field, { ...page, filters })).toEqual({ records: [record], total: 1 })
    await expect(solo.create(field, { id: 'two', [field]: '%' })).rejects.toMatchObject({ detail: field })
    await store.enforceUnique(field, [])
    await solo.create(field, { id: 'two', [field]: '%' })
  },
)

test('compound uniqueness compares complete field groups within each owner', async () => {
  const note = { id: 'a', category: 'private', code: 'X' }

  await store.enforceUnique('notes', [{ fields: ['category', 'code'] }])
  await blue.create('notes', note)
  await green.create('notes', note)
  await blue.create('notes', { ...note, id: 'b', category: 'work' })
  await blue.create('notes', { ...note, id: 'c', code: 'x' })
  await blue.create('notes', { id: 'd', category: 'private', code: null })
  await blue.create('notes', { id: 'e', category: 'private' })
  await expect(blue.create('notes', { ...note, id: 'f' })).rejects.toMatchObject({
    status: 409,
    detail: 'category, code',
  })
})

test('conditional uniqueness checks every literal predicate on create and update', async () => {
  const where = { active: true, "it's.open": "O'Brien", version: 1, deleted: null }
  const note = { ...where, id: 'a', category: 'Blue', code: 'X' }

  await store.enforceUnique('notes', [{ fields: ['category', 'code'], caseSensitive: false, where }])
  await solo.create('notes', note)
  await solo.create('notes', { ...note, id: 'b', active: 1 })
  await solo.create('notes', { ...note, id: 'c', "it's.open": "o'brien" })
  await solo.create('notes', { ...note, id: 'd', version: '1' })
  await solo.create('notes', {
    id: 'e',
    active: true,
    "it's.open": "O'Brien",
    version: 1,
    category: 'Blue',
    code: 'X',
  })

  const inactive = { ...note, id: 'f', active: false, category: 'blue', code: 'x' }
  const active = { ...inactive, active: true }

  await solo.create('notes', inactive)
  await expect(solo.update('notes', active, inactive)).rejects.toMatchObject({ detail: 'category, code' })
  expect(await solo.get('notes', 'f')).toEqual(inactive)
  await solo.update('notes', { ...note, active: false }, note)
  expect(await solo.update('notes', active, inactive)).toBe(true)
})

test('replacing options under the same name rolls back if existing records clash', async () => {
  const rule = { name: 'activeCode', fields: ['code'], where: { active: true } }

  await store.enforceUnique('notes', [rule])
  await solo.create('notes', { id: 'a', code: 'A', active: true })
  await solo.create('notes', { id: 'b', code: 'a', active: true })
  await expect(store.enforceUnique('notes', [{ ...rule, caseSensitive: false }])).rejects.toMatchObject({
    detail: 'activeCode',
  })
  await expect(solo.create('notes', { id: 'c', code: 'a', active: true })).rejects.toMatchObject({
    detail: 'activeCode',
  })
  await store.enforceUnique('notes', [{ ...rule, where: { active: false } }])
  await solo.create('notes', { id: 'c', code: 'a', active: true })
})

test('invalid uniqueness options never replace an active rule', async () => {
  await store.enforceUnique('notes', ['code'])
  await solo.create('notes', { id: 'a', code: 'A' })

  for (const invalid of [
    'other',
    [{ fields: ['title'], caseSensitive: 'false' }],
    [{ fields: ['title'], where: { active: [true] } }],
    [{ fields: ['title'], where: { count: Number.NaN } }],
    [{ fields: ['title'], where: null }],
    [{ fields: ['title'], name: ' ' }],
    [
      { fields: ['title'], name: 'same' },
      { fields: ['body'], name: 'same' },
    ],
    [{ fields: ['title', 'title'] }],
    [{ fields: [] }],
  ]) {
    // @ts-expect-error Pass invalid JavaScript input to check that existing uniqueness rules survive rejection.
    await expect(store.enforceUnique('notes', invalid)).rejects.toBeInstanceOf(TypeError)
  }

  await expect(solo.create('notes', { id: 'b', code: 'A' })).rejects.toMatchObject({ detail: 'code' })
})

test('datastore comparisons exclude other JSON types and validate operators before querying', async () => {
  const date = { id: 'date', value: '2024-01-01' }
  const number = { id: 'number', value: 1 }
  const rows: DatastoreRecord[] = [
    date,
    number,
    { id: 'other', value: true },
    { id: 'missing' },
    { id: 'null', value: null },
  ]

  for (const row of rows) {
    await blue.create('mixed', row)
  }

  for (const [filter, expected] of [
    [{ format: 'date', operator: 'lt', value: '2024-01-02' }, date],
    [{ operator: 'gt', value: 0 }, number],
    [{ operator: 'ne', value: 2 }, number],
  ] as const) {
    const result = await blue.list('mixed', { ...page, filters: [{ field: 'value', ...filter }] })

    expect(result).toEqual({ records: [expected], total: 1 })
  }

  for (const filter of [
    { operator: 'invalid' as never, value: 1 },
    { operator: 'gte', value: 'abc' },
    { operator: 'lte', value: true },
    { format: 'date', operator: 'eq', value: 'invalid' },
  ] as const) {
    await expect(blue.list('mixed', { ...page, filters: [{ field: 'value', ...filter }] })).rejects.toThrow(
      InputValidationError,
    )
  }
})

test('enabled filters count a missing legacy flag as true without matching null or other missing fields', async () => {
  const legacy = { id: 'legacy' }
  const active = { id: 'active', enabled: true }
  const disabled = { id: 'disabled', enabled: false }

  for (const record of [legacy, active, disabled, { id: 'null', enabled: null }, { id: 'numeric', enabled: 1 }]) {
    await solo.create('notes', record)
  }

  for (const [operator, value, records] of [
    ['eq', true, [legacy, active]],
    ['ne', false, [legacy, active]],
    ['eq', false, [disabled]],
    ['ne', true, [disabled]],
  ] as const) {
    const filters = [{ field: 'enabled', operator, value }]

    expect(await solo.list('notes', { ...page, filters })).toEqual({ records: [...records], total: records.length })
  }
  const filters = [{ field: 'visible', value: true }]

  expect(await solo.list('notes', { ...page, filters })).toEqual({ records: [], total: 0 })
})

test('sorting by enabled keeps legacy records tied with active ones in either direction', async () => {
  const active = { id: 'active', enabled: true }
  const legacy = { id: 'legacy' }
  const disabled = { id: 'disabled', enabled: false }
  const empty = { id: 'null', enabled: null }

  for (const record of [active, legacy, disabled, empty]) await solo.create('notes', record)

  for (const [descending, expected] of [
    [false, [empty, disabled, active, legacy]],
    [true, [active, legacy, disabled, empty]],
  ] as const) {
    const sort = [{ field: 'enabled', descending }]

    expect((await solo.list('notes', { ...page, sort })).records).toEqual([...expected])
  }
})
