import { initializeConfig } from '#services'

type LogMethod = {
  /** Logs a message. */
  (message: string): void

  /** Logs a message with structured fields. */
  (fields: Record<string, unknown>, message: string): void
}

type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'

export type Logger = Pick<FineLogger, LogLevel>

type RequestFields = { requestId: string; method: string; path: string }

export interface LoggerBackend {
  /** Apply the backend's native severity threshold and write the normalized event. */
  write(level: LogLevel, fields: Record<string, unknown>, message: string): void
}

export class FineLogger {
  static #instanceId: string | undefined
  readonly #backend: LoggerBackend
  readonly #fields: Record<string, unknown>

  /** Keep bound metadata private so calls cannot change other entries. */
  private constructor(backend: LoggerBackend, fields: Record<string, unknown> = {}) {
    this.#backend = backend
    this.#fields = fields
  }

  /** Prepare the selected backend without starting a server or publishing a shared logger. */
  static async create() {
    initializeConfig()
    const { createBackend } = await import('#logging')
    const backend = await createBackend()

    FineLogger.#instanceId ??= crypto.randomUUID()

    return new FineLogger(backend, { instanceId: FineLogger.#instanceId })
  }

  /** Adapt a supplied middleware logger without initializing a backend or adding a process ID. */
  static from(logger: Logger): FineLogger {
    if (logger instanceof FineLogger) return logger

    return new FineLogger({
      /** Keep the original receiver for loggers with methods that use this. */
      write(level, fields, message) {
        logger[level](fields, message)
      },
    })
  }

  /** Snapshot only request metadata, keeping the process identity and original logger intact. */
  forRequest({ requestId, method, path }: RequestFields) {
    return new FineLogger(this.#backend, { ...this.#fields, requestId, method, path })
  }

  /** Honor caller redaction before binding trusted fields. Never fall back to the raw record on failure. */
  #entry(fields: Record<string, unknown>): Record<string, unknown> {
    try {
      const serialize = fields.toJSON
      const value: unknown = typeof serialize === 'function' ? serialize.call(fields, '') : fields

      if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...this.#fields }
      const entry = { ...value, ...this.#fields }

      // A second top-level serializer could replace the entire event, including trusted metadata.
      if (typeof entry.toJSON === 'function') delete entry.toJSON

      return entry
    } catch {
      return { ...this.#fields }
    }
  }

  /** Bind the level once for detached calls and apply trusted metadata after caller fields. */
  #bind(level: LogLevel): LogMethod {
    return (fields, message: string = '') => {
      if (typeof fields === 'string') return this.#backend.write(level, { ...this.#fields }, fields)
      this.#backend.write(level, this.#entry(fields), message)
    }
  }

  readonly trace = this.#bind('trace')
  readonly debug = this.#bind('debug')
  readonly info = this.#bind('info')
  readonly warn = this.#bind('warn')
  readonly error = this.#bind('error')
  readonly fatal = this.#bind('fatal')
}
