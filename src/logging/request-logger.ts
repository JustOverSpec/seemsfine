import type { LoggerBackend, LogMethod } from './backend.ts'

/** Bind request fields without changing the application logger or its level filtering. */
export function requestLogger(
  logger: LoggerBackend,
  request: { requestId: string; method: string; path: string },
): LoggerBackend {
  /** Apply the request fields last so caller fields cannot replace them. */
  function method(level: keyof LoggerBackend): LogMethod {
    return (fields: string | Record<string, unknown>, message: string = '') => {
      if (typeof fields === 'string') logger[level](request, fields)
      else logger[level]({ ...fields, ...request }, message)
    }
  }

  return {
    trace: method('trace'),
    debug: method('debug'),
    info: method('info'),
    warn: method('warn'),
    error: method('error'),
    fatal: method('fatal'),
  }
}
