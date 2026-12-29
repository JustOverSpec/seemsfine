import { afterEach, beforeEach, expect, test } from 'bun:test'

import type { DatastoreOperations, Relationship, SqliteDatastore } from '#datastores'
import { createSqliteDatastore } from '#datastores'
import { RecordNotFoundError } from '#errors'

let store: SqliteDatastore
let solo: DatastoreOperations
let blue: DatastoreOperations
let green: DatastoreOperations
const customer: Relationship = {
  field: 'customerId',
  target: 'customers',
  onDelete: 'restrict',
  required: true,
  nullable: false,
  parent: false,
}

beforeEach(() => {
  store = createSqliteDatastore(':memory:')
  solo = store.getScopedOperations({ solo: true })
  blue = store.getScopedOperations({ tenantId: 'blue' })
  green = store.getScopedOperations({ tenantId: 'green' })
})

afterEach(() => store.close())

test('a write can only reference a string ID in the same collection and owner', async () => {
  const booking = { id: 'b', customerId: '1' }

  await store.enforceRelationships(new Map([['bookings', [customer]]]))
  await green.create('customers', { id: '1' })
  await blue.create('stylists', { id: '1' })
  await expect(blue.create('bookings', booking)).rejects.toBeInstanceOf(RecordNotFoundError)
  await blue.create('customers', { id: '1' })

  for (const customerId of [1, undefined, null, true]) {
    await expect(
      blue.create('bookings', { id: 'b', ...(customerId === undefined ? {} : { customerId }) }),
    ).rejects.toBeInstanceOf(RecordNotFoundError)
  }

  await blue.create('bookings', booking)
  await expect(blue.update('bookings', { id: 'b', customerId: '2' }, booking)).rejects.toBeInstanceOf(
    RecordNotFoundError,
  )
  expect(await blue.get('bookings', 'b')).toEqual(booking)
})

test('only optional fields may be absent and only nullable fields may be null', async () => {
  const optional = { ...customer, required: false }
  const nullable = { ...customer, nullable: true }

  await store.enforceRelationships(
    new Map([
      ['bookings', [optional]],
      ['orders', [nullable]],
    ]),
  )
  await solo.create('bookings', { id: 'b' })
  await solo.create('orders', { id: 'o', customerId: null })
  await expect(solo.create('bookings', { id: 'x', customerId: null })).rejects.toBeInstanceOf(RecordNotFoundError)
  await expect(solo.create('orders', { id: 'x' })).rejects.toBeInstanceOf(RecordNotFoundError)
})

test('a parent cannot be reassigned even when the other parent exists', async () => {
  const booking = { id: 'b', customerId: 'a' }

  await store.enforceRelationships(new Map([['bookings', [{ ...customer, parent: true }]]]))
  await solo.create('customers', { id: 'a' })
  await solo.create('customers', { id: 'b' })
  await solo.create('bookings', booking)
  await expect(solo.update('bookings', { id: 'b', customerId: 'b' }, booking)).rejects.toMatchObject({ status: 409 })
  expect(await solo.get('bookings', 'b')).toEqual(booking)
})

test('restrict blocks deleting referenced targets in the same owner only', async () => {
  await store.enforceRelationships(new Map([['bookings', [customer]]]))
  await blue.create('customers', { id: 'a' })
  await green.create('customers', { id: 'a' })
  await blue.create('bookings', { id: 'b', customerId: 'a' })
  await expect(blue.delete('customers', 'a')).rejects.toMatchObject({ status: 409 })
  expect(await green.delete('customers', 'a')).toBe(true)
  expect(await blue.delete('bookings', 'b')).toBe(true)
  expect(await blue.delete('customers', 'a')).toBe(true)
})

test('nested cascades are owner-scoped and roll back when a descendant is protected', async () => {
  const booking = { ...customer, field: 'bookingId', target: 'bookings' }

  await store.enforceRelationships(
    new Map([
      ['bookings', [{ ...customer, onDelete: 'cascade' }]],
      ['notes', [{ ...booking, onDelete: 'cascade' }]],
      ['payments', [booking]],
    ]),
  )

  for (const records of [blue, green]) {
    await records.create('customers', { id: 'a' })
    await records.create('bookings', { id: 'b', customerId: 'a' })
    await records.create('notes', { id: 'n', bookingId: 'b' })
  }

  await blue.create('payments', { id: 'p', bookingId: 'b' })
  await expect(blue.delete('customers', 'a')).rejects.toMatchObject({ status: 409 })
  expect(await blue.get('notes', 'n')).not.toBeNull()
  await blue.delete('payments', 'p')
  expect(await blue.delete('customers', 'a')).toBe(true)
  expect(await blue.get('bookings', 'b')).toBeNull()
  expect(await blue.get('notes', 'n')).toBeNull()
  expect(await green.get('notes', 'n')).not.toBeNull()
})

test('setNull clears a literal field, refreshes updatedAt and retains the dependent record', async () => {
  const field = `assigned."customer's"[0]`
  const booking = { id: 'b', [field]: 'a', updatedAt: '2000-01-01T00:00:00.000Z', status: 'booked' }

  await store.enforceRelationships(
    new Map([['bookings', [{ ...customer, field, onDelete: 'setNull', nullable: true }]]]),
  )
  await solo.create('customers', { id: 'a' })
  await solo.create('bookings', booking)
  expect(await solo.delete('customers', 'a')).toBe(true)
  const stored = await solo.get('bookings', 'b')

  expect(stored).toEqual({ ...booking, [field]: null, updatedAt: expect.any(String) })
  expect(stored?.updatedAt).not.toBe(booking.updatedAt)
})

test('restrict takes precedence when cascade also points to the same target', async () => {
  const booking = { id: 'b', customerId: 'x', payerId: 'x' }

  await store.enforceRelationships(
    new Map([['bookings', [customer, { ...customer, field: 'payerId', onDelete: 'cascade' }]]]),
  )
  await solo.create('customers', { id: 'x' })
  await solo.create('bookings', booking)
  await expect(solo.delete('customers', 'x')).rejects.toMatchObject({ status: 409 })
  expect(await solo.get('bookings', 'b')).toEqual(booking)
})

test('one delete clears every matching nullable link together and cascades first', async () => {
  const nullable: Relationship = { ...customer, onDelete: 'setNull', nullable: true }

  await store.enforceRelationships(
    new Map([
      [
        'bookings',
        [{ ...customer, field: 'payerId', onDelete: 'cascade' }, nullable, { ...nullable, field: 'alternateId' }],
      ],
    ]),
  )

  for (const id of ['x', 'y']) await solo.create('customers', { id })
  await solo.create('bookings', { id: 'a', customerId: 'x', alternateId: 'x', payerId: 'y' })
  await solo.create('bookings', { id: 'b', customerId: 'x', alternateId: 'y', payerId: 'y' })
  await solo.create('bookings', { id: 'c', customerId: 'x', alternateId: 'x', payerId: 'x' })
  await solo.delete('customers', 'x')
  expect(await solo.get('bookings', 'a')).toEqual({ id: 'a', customerId: null, alternateId: null, payerId: 'y' })
  expect(await solo.get('bookings', 'b')).toEqual({ id: 'b', customerId: null, alternateId: 'y', payerId: 'y' })
  expect(await solo.get('bookings', 'c')).toBeNull()
})

test('invalid existing data rolls back the entire relationship change', async () => {
  await store.enforceRelationships(new Map([['bookings', [customer]]]))
  await solo.create('customers', { id: 'a' })
  await solo.create('bookings', { id: 'b', customerId: 'a' })
  await solo.create('orders', { id: 'o', customerId: 'missing' })
  const changed = new Map<string, Relationship[]>([
    ['bookings', []],
    ['orders', [customer]],
  ])

  await expect(store.enforceRelationships(changed)).rejects.toMatchObject({ status: 409 })
  await expect(solo.delete('customers', 'a')).rejects.toMatchObject({ status: 409 })
  await solo.create('customers', { id: 'missing' })
  await store.enforceRelationships(changed)
  expect(await solo.delete('customers', 'a')).toBe(true)
  await expect(solo.delete('customers', 'missing')).rejects.toMatchObject({ status: 409 })
})

test('nested setNull actions can reach a dependent through two collections', async () => {
  const optional: Relationship = { ...customer, nullable: true, onDelete: 'setNull' }

  await store.enforceRelationships(
    new Map([
      ['notes', [optional, { ...optional, target: 'bookings', field: 'bookingId' }]],
      ['bookings', [{ ...customer, onDelete: 'cascade' }]],
    ]),
  )
  await solo.create('customers', { id: 'a' })
  await solo.create('bookings', { id: 'b', customerId: 'a' })
  await solo.create('notes', { id: 'n', customerId: 'a', bookingId: 'b' })
  expect(await solo.delete('customers', 'a')).toBe(true)
  expect(await solo.get('notes', 'n')).toEqual({ id: 'n', customerId: null, bookingId: null })
})

test('invalid datastore rules cannot silently remove deletion protection', async () => {
  await store.enforceRelationships(new Map([['bookings', [customer]]]))
  await solo.create('customers', { id: 'a' })
  await solo.create('bookings', { id: 'b', customerId: 'a' })

  for (const rule of [
    { ...customer, onDelete: 'typo' },
    { ...customer, onDelete: 'setNull' },
    { ...customer, field: 'id' },
    { ...customer, parent: true, required: false },
  ]) {
    await expect(store.enforceRelationships(new Map([['bookings', [rule as Relationship]]]))).rejects.toBeInstanceOf(
      TypeError,
    )
  }

  await expect(solo.delete('customers', 'a')).rejects.toMatchObject({ status: 409 })
})

test.each([true, false])(
  'restrict checks the initial graph before cascading (payments first: %j)',
  async (paymentsFirst) => {
    const salon: Relationship = { ...customer, target: 'salons', field: 'salonId', onDelete: 'cascade' }
    const booking = { ...customer, target: 'bookings', field: 'bookingId' }
    const rules: [string, Relationship[]][] = [
      ['payments', [salon, booking]],
      ['bookings', [salon]],
    ]

    // The payment protects the booking but would itself disappear in the salon cascade.
    // Reverse registration to catch a delete that succeeds only when the payment disappears first.
    await store.enforceRelationships(new Map(paymentsFirst ? rules : rules.reverse()))

    for (const records of [blue, green]) {
      await records.create('salons', { id: 's' })
      await records.create('bookings', { id: 'b', salonId: 's' })
    }

    await blue.create('payments', { id: 'p', salonId: 's', bookingId: 'b' })
    await expect(blue.delete('salons', 's')).rejects.toMatchObject({ status: 409 })
    expect(await blue.get('payments', 'p')).not.toBeNull()
    expect(await green.delete('salons', 's')).toBe(true)
    await blue.create('salons', { id: 'other' })
    await blue.create('bookings', { id: 'other', salonId: 'other' })
    expect(await blue.delete('salons', 'other')).toBe(true)
    await store.enforceRelationships(new Map([['payments', [salon, { ...booking, onDelete: 'cascade' }]]]))
    expect(await blue.delete('salons', 's')).toBe(true)
    expect(await blue.get('payments', 'p')).toBeNull()
    expect(await blue.get('bookings', 'b')).toBeNull()
  },
)

test('new references and parents require an enabled target, including on reassignment', async () => {
  await store.enforceRelationships(
    new Map([
      ['bookings', [customer]],
      ['notes', [{ ...customer, parent: true }]],
    ]),
  )
  await solo.create('customers', { id: 'disabled', enabled: false })
  await solo.create('customers', { id: 'legacy' })
  const booking = { id: 'b', customerId: 'legacy' }
  const unavailable = { id: 'b', customerId: 'disabled' }

  await expect(solo.create('bookings', unavailable)).rejects.toBeInstanceOf(RecordNotFoundError)
  await expect(solo.create('notes', unavailable)).rejects.toBeInstanceOf(RecordNotFoundError)
  await solo.create('bookings', booking)
  await expect(solo.update('bookings', unavailable, booking)).rejects.toBeInstanceOf(RecordNotFoundError)
  expect(await solo.get('bookings', 'b')).toEqual(booking)
})

test('existing links survive target disablement, unrelated updates and reinstallation of relationship rules', async () => {
  const active = { id: 'a', enabled: true }
  const disabled = { ...active, enabled: false }
  const booking = { id: 'b', customerId: 'a' }
  const changed = { ...booking, note: 'follow up' }

  await store.enforceRelationships(new Map([['bookings', [customer]]]))
  await solo.create('customers', active)
  await solo.create('bookings', booking)
  await solo.update('customers', disabled, active)
  expect(await solo.update('bookings', changed, booking)).toBeTrue()
  // Force a fresh integrity check to verify that a disabled target still satisfies an existing link.
  await store.enforceRelationships(new Map([['bookings', [{ ...customer, required: false }]]]))
  expect(await solo.get('bookings', 'b')).toEqual(changed)
  await expect(solo.create('bookings', { ...booking, id: 'other' })).rejects.toBeInstanceOf(RecordNotFoundError)
})
