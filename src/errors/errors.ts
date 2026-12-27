export class FineError extends Error {
  declare name: string
  declare status: number
  declare title: string
  declare detail?: string | object

  /** Keep the concrete type and title for diagnostics and the status and detail for HTTP responses. */
  constructor(status = 500, title: string, detail?: string | object) {
    super(title)
    this.name = this.constructor.name
    this.status = status
    this.title = title
    this.detail = detail
  }
}

export class ConfigurationError extends FineError {
  /** Default to 500 because correcting invalid settings requires a deployment change. */
  constructor(status = 500, title = 'configuration error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class InputValidationError extends FineError {
  /** Default to 422 so clients can distinguish invalid field values from malformed JSON. */
  constructor(status = 422, title = 'input validation error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class OutputValidationError extends FineError {
  /** Default to 500 because the server is responsible for producing a valid response. */
  constructor(status = 500, title = 'output validation error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class PreconditionFailedError extends FineError {
  /** Default to 412 to tell clients that a prerequisite for this request was unmet. */
  constructor(status = 412, title = 'precondition failed', detail?: string | object) {
    super(status, title, detail)
  }
}

export class BadRequestError extends FineError {
  /** Default to 400 so clients know to fix the request syntax before retrying. */
  constructor(status = 400, title = 'bad request', detail?: string | object) {
    super(status, title, detail)
  }
}

export class DatastoreError extends FineError {
  /** Default to 500 to keep internal storage diagnostics out of client responses. */
  constructor(status = 500, title = 'datastore error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class ConnectionError extends DatastoreError {
  /** Default to 500 because connectivity is a server concern. The HTTP handler can respond with 503 or exit. */
  constructor(status = 500, title = 'failed to connect to database', detail?: string | object) {
    super(status, title, detail)
  }
}

export class QueryError extends DatastoreError {
  /** Default to 500 so the error handler keeps query details in server logs. */
  constructor(status = 500, title = 'database query failed', detail?: string | object) {
    super(status, title, detail)
  }
}

export class UniqueViolationError extends DatastoreError {
  /** Default to 409 so clients can resolve the conflict with an existing key. */
  constructor(status = 409, title = 'uniqueness violation', detail?: string | object) {
    super(status, title, detail)
  }
}

export class ConstraintViolationError extends DatastoreError {
  /** Default to 400 to signal that the submitted data violates a storage rule. */
  constructor(status = 400, title = 'database constraint violation', detail?: string | object) {
    super(status, title, detail)
  }
}

export class RecordNotFoundError extends DatastoreError {
  /** Default to 404 so a lookup outside the current scope looks like any other missing record. */
  constructor(status = 404, title = 'record not found', detail?: string | object) {
    super(status, title, detail)
  }
}

export class TransactionError extends DatastoreError {
  /** Default to 500 to keep transaction diagnostics private when an operation fails. */
  constructor(status = 500, title = 'database transaction failed', detail?: string | object) {
    super(status, title, detail)
  }
}
