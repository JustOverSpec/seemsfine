export type LogMethod = {
  /** Logs a message. */
  (message: string): void

  /** Logs a message with structured fields. */
  (fields: Record<string, unknown>, message: string): void
}

export interface Logger {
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

/** Bind each level once so callers can destructure methods without losing the backend or request context. */
export function loggerMethods(bind: (level: keyof Logger) => LogMethod): Logger {
  return {
    trace: bind('trace'),
    debug: bind('debug'),
    info: bind('info'),
    warn: bind('warn'),
    error: bind('error'),
    fatal: bind('fatal'),
  }
}
