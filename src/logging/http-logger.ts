import type { Logger } from './logger.ts'
import { loggerMethods } from './logger.ts'

type RequestFields = { requestId: string; method: string; path: string }

/** Apply request fields last so callers cannot replace them or change the application logger. */
export function createHttpLogger(logger: Logger, request: RequestFields) {
  return loggerMethods((level) => (fields, message: string = '') => {
    if (typeof fields === 'string') logger[level](request, fields)
    else logger[level]({ ...fields, ...request }, message)
  })
}
