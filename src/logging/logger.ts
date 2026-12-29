import { config, initializeConfig } from '#services'

/** Keep event properties separate from the message so backends can serialize them as named fields. */
export type LogFields = Record<string, unknown>

type LogMethod = {
  /** Log a message with the process instance ID so events can be traced to their source. */
  (message: string): void

  /** Log fields alongside the message so consumers can query them without parsing the text. */
  (fields: LogFields, message: string): void
}

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'

/**
 * Each backend uses its library’s native filtering and formatting so applications can switch libraries
 * without changing how they supply messages and structured fields.
 */
export interface LoggerBackend {
  /** Apply the native severity threshold so only events at enabled levels reach the destination. */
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
 * Attach one instance ID to every event so logs from successive servers in this process can be correlated.
 * Delegate filtering and formatting to the selected backend so callers can use the same methods with each library.
 */
export class FineLogger {
  static #instanceId: string | undefined
  readonly #backend: LoggerBackend

  /** Keep construction private so every logger receives a fully initialized backend. */
  private constructor(backend: LoggerBackend) {
    this.#backend = backend
  }

  /** Prepare a logger for standalone use without starting a server or replacing the shared logger. */
  static async create() {
    initializeConfig()
    const backend = await FineLogger.#createBackend()

    FineLogger.#instanceId ??= crypto.randomUUID()

    return new FineLogger(backend)
  }

  /**
   * Resolve optional peers before importing the selected adapter so a missing dependency produces
   * an actionable install message. Importing all adapters at module load would require applications
   * to install every logging library, even when they never initialize a logger.
   */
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

  /**
   * Honor a caller's top-level toJSON before adding the trusted instance ID. Copy the redacted
   * fields so a backend can edit its own event even when the caller froze the original object.
   *
   * If serialization fails or returns something other than a field map, keep the message and
   * instance ID alone. Falling back to the original fields could expose values meant to be hidden.
   */
  #prepareLogFields(fields: LogFields): LogFields {
    const instanceId = FineLogger.#instanceId

    try {
      const serialize = fields.toJSON
      const value: unknown = typeof serialize === 'function' ? serialize.call(fields, '') : fields

      if (!value || typeof value !== 'object' || Array.isArray(value)) return { instanceId }
      const entry: LogFields = { ...value, instanceId }

      // Remove any remaining top-level serializer so it cannot replace trusted metadata.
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
