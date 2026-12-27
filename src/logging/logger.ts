import { config, initializeConfig } from '#services'

/** Structured values supplied alongside a log message. */
export type LogFields = Record<string, unknown>

type LogMethod = {
  /** Logs a message. */
  (message: string): void

  /** Logs a message with structured fields. */
  (fields: LogFields, message: string): void
}

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'

/**
 * Each backend initializes its logging library and uses the library's native filtering,
 * formatting and output facilities to write events prepared by FineLogger.
 */
export interface LoggerBackend {
  /** Apply the backend's native severity threshold and write the normalized event. */
  log(level: LogLevel, fields: LogFields, message: string): void
}

// Check only the peer itself so errors inside installed packages still reach the caller unchanged.
function assertDependencyInstalled(name: string) {
  try {
    import.meta.resolve(name)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error(`Missing logging dependency ${name}. Install it with bun add ${name}`, { cause: error })
    }

    throw error
  }
}

/**
 * FineLogger assigns one instance ID per process and prepares structured fields for each log entry.
 * The configured backend handles filtering and output for every call.
 */
export class FineLogger {
  static #instanceId: string | undefined
  readonly #backend: LoggerBackend

  /** Keep construction private so every logger receives a fully initialized backend. */
  private constructor(backend: LoggerBackend) {
    this.#backend = backend
  }

  /** Prepare the selected backend without starting a server or publishing a shared logger. */
  static async create() {
    initializeConfig()
    const backend = await FineLogger.#createBackend()

    FineLogger.#instanceId ??= crypto.randomUUID()

    return new FineLogger(backend)
  }

  /** Load only the selected backend and explain which optional package a caller needs to install. */
  static async #createBackend(): Promise<LoggerBackend> {
    switch (config.serverLogLibrary) {
      case 'pino': {
        assertDependencyInstalled('pino')
        if (config.serverLogFormat === 'pretty') assertDependencyInstalled('pino-pretty')

        const { default: PinoBackend } = await import('#logging/backends/pino')

        return new PinoBackend()
      }
      case 'logtape': {
        assertDependencyInstalled('@logtape/logtape')

        const { default: LogTapeBackend } = await import('#logging/backends/logtape')

        return new LogTapeBackend()
      }
      case 'evlog': {
        assertDependencyInstalled('evlog')

        const { default: EvlogBackend } = await import('#logging/backends/evlog')

        return new EvlogBackend()
      }
    }
  }

  /** Apply caller redaction first so the instance ID wins. If redaction fails, omit all caller fields. */
  #prepareLogFields(fields: LogFields): LogFields {
    const instanceId = FineLogger.#instanceId

    try {
      const serialize = fields.toJSON
      const value: unknown = typeof serialize === 'function' ? serialize.call(fields, '') : fields

      if (!value || typeof value !== 'object' || Array.isArray(value)) return { instanceId }
      const entry: LogFields = { ...value, instanceId }

      // A second top-level serializer could replace the entire event, including trusted metadata.
      if (typeof entry.toJSON === 'function') delete entry.toJSON

      return entry
    } catch {
      return { instanceId }
    }
  }

  /** Bind each level to this logger so destructuring a method preserves its backend and trusted metadata. */
  #bindLogMethod(level: LogLevel): LogMethod {
    return (fields, message: string = '') => {
      if (typeof fields === 'string') return this.#backend.log(level, { instanceId: FineLogger.#instanceId }, fields)
      this.#backend.log(level, this.#prepareLogFields(fields), message)
    }
  }

  readonly trace = this.#bindLogMethod('trace')
  readonly debug = this.#bindLogMethod('debug')
  readonly info = this.#bindLogMethod('info')
  readonly warn = this.#bindLogMethod('warn')
  readonly error = this.#bindLogMethod('error')
  readonly fatal = this.#bindLogMethod('fatal')
}
