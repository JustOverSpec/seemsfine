import { expect, test } from 'bun:test'

import {
  BadRequestError,
  ConfigurationError,
  ConnectionError,
  ConstraintViolationError,
  DatastoreError,
  FineError,
  InputValidationError,
  OutputValidationError,
  PreconditionFailedError,
  QueryError,
  RecordNotFoundError,
  TransactionError,
  UniqueViolationError,
} from 'seemsfine'

test('FineError accepts an omitted status and an explicit title', () => {
  const error = new FineError(undefined, 'unexpected')

  expect(error).toBeInstanceOf(Error)
  expect(error).toMatchObject({ name: 'FineError', message: 'unexpected', status: 500, title: 'unexpected' })
  expect(error.detail).toBeUndefined()
})

test.each([
  [ConfigurationError, 500, 'configuration error', FineError],
  [InputValidationError, 422, 'input validation error', FineError],
  [OutputValidationError, 500, 'output validation error', FineError],
  [PreconditionFailedError, 412, 'precondition failed', FineError],
  [BadRequestError, 400, 'bad request', FineError],
  [DatastoreError, 500, 'datastore error', FineError],
  [ConnectionError, 500, 'failed to connect to database', DatastoreError],
  [QueryError, 500, 'database query failed', DatastoreError],
  [UniqueViolationError, 409, 'uniqueness violation', DatastoreError],
  [ConstraintViolationError, 400, 'database constraint violation', DatastoreError],
  [RecordNotFoundError, 404, 'record not found', DatastoreError],
  [TransactionError, 500, 'database transaction failed', DatastoreError],
] as const)('%p preserves its hierarchy, defaults and overrides', (ErrorClass, status, title, Parent) => {
  const error = new ErrorClass()
  const detail = { reason: 'custom detail' }
  const custom = new ErrorClass(418, 'custom title', detail)

  expect(error).toBeInstanceOf(Parent)
  expect(error).toBeInstanceOf(FineError)
  expect(error).toMatchObject({ name: ErrorClass.name, status, title, message: title })
  expect(custom).toMatchObject({ name: ErrorClass.name, status: 418, title: 'custom title', message: 'custom title' })
  expect(custom.detail).toBe(detail)
})
