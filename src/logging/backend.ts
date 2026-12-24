export interface LogMethod {
  /** Logs a message. */
  (message: string): void

  /** Logs a message with structured fields. */
  (fields: Record<string, unknown>, message: string): void
}

export interface LoggerBackend {
  /** Logs at trace level. */
  trace: LogMethod

  /** Logs at debug level. */
  debug: LogMethod

  /** Logs at info level. */
  info: LogMethod

  /** Logs at warn level. */
  warn: LogMethod

  /** Logs at error level. */
  error: LogMethod

  /** Logs at fatal level. */
  fatal: LogMethod
}
