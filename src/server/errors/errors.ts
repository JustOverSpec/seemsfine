export class FineError extends Error {
  declare name: string
  declare status: number
  declare title: string
  declare detail?: string | object

  /** Uses the title as the error message and retains the concrete error name, status and optional detail. */
  constructor(status = 500, title: string, detail?: string | object) {
    super(title)
    this.name = this.constructor.name
    this.status = status
    this.title = title
    this.detail = detail
  }
}

export class ConfigurationError extends FineError {
  /** Defaults a configuration failure to HTTP 500. */
  constructor(status = 500, title = 'configuration error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class InputValidationError extends FineError {
  /** Defaults an input validation failure to HTTP 422. */
  constructor(status = 422, title = 'input validation error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class OutputValidationError extends FineError {
  /** Defaults an output validation failure to HTTP 500. */
  constructor(status = 500, title = 'output validation error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class PreconditionFailedError extends FineError {
  /** Defaults a failed precondition to HTTP 412. */
  constructor(status = 412, title = 'precondition failed', detail?: string | object) {
    super(status, title, detail)
  }
}

export class BadRequestError extends FineError {
  /** Defaults a malformed request to HTTP 400. */
  constructor(status = 400, title = 'bad request', detail?: string | object) {
    super(status, title, detail)
  }
}

export class DatastoreError extends FineError {
  /** Defaults a datastore failure to HTTP 500. */
  constructor(status = 500, title = 'datastore error', detail?: string | object) {
    super(status, title, detail)
  }
}

export class ConnectionError extends DatastoreError {
  /** Defaults a database connection failure to HTTP 500. */
  constructor(status = 500, title = 'failed to connect to database', detail?: string | object) {
    super(status, title, detail)
  }
}

export class QueryError extends DatastoreError {
  /** Defaults a failed database query to HTTP 500. */
  constructor(status = 500, title = 'database query failed', detail?: string | object) {
    super(status, title, detail)
  }
}

export class UniqueViolationError extends DatastoreError {
  /** Defaults a uniqueness conflict to HTTP 409. */
  constructor(status = 409, title = 'uniqueness violation', detail?: string | object) {
    super(status, title, detail)
  }
}

export class ConstraintViolationError extends DatastoreError {
  /** Defaults a database constraint violation to HTTP 400. */
  constructor(status = 400, title = 'database constraint violation', detail?: string | object) {
    super(status, title, detail)
  }
}

export class RecordNotFoundError extends DatastoreError {
  /** Defaults a missing record to HTTP 404. */
  constructor(status = 404, title = 'record not found', detail?: string | object) {
    super(status, title, detail)
  }
}

export class TransactionError extends DatastoreError {
  /** Defaults a failed database transaction to HTTP 500. */
  constructor(status = 500, title = 'database transaction failed', detail?: string | object) {
    super(status, title, detail)
  }
}
