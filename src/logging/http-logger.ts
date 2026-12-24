import type { Logger, LogMethod } from './logger.ts'

type RequestFields = { requestId: string; method: string; path: string }

export class HttpLogger implements Logger {
  readonly #logger: Logger
  readonly #request: RequestFields

  readonly trace = this.#method('trace')
  readonly debug = this.#method('debug')
  readonly info = this.#method('info')
  readonly warn = this.#method('warn')
  readonly error = this.#method('error')
  readonly fatal = this.#method('fatal')

  /** Bind request fields without changing the application logger or its level filtering. */
  constructor(logger: Logger, request: RequestFields) {
    this.#logger = logger
    this.#request = request
  }

  /** Apply the request fields last so caller fields cannot replace them. */
  #method(level: keyof Logger): LogMethod {
    return (fields: string | Record<string, unknown>, message: string = '') => {
      if (typeof fields === 'string') this.#logger[level](this.#request, fields)
      else this.#logger[level]({ ...fields, ...this.#request }, message)
    }
  }
}
