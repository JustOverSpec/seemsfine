import type { LogLevel, Sink } from '@logtape/logtape'
import { getAnsiColorFormatter, getConsoleSink, getJsonLinesFormatter, withFilter } from '@logtape/logtape'

import type { Logger, LogMethod } from '../logger.ts'
import { getConfig } from '#services'

export class LogTapeLogger implements Logger {
  readonly #instanceId: string
  readonly #pretty = getConfig().serverLogFormat === 'pretty'
  readonly #sink: Sink

  readonly trace = this.#method('trace')
  readonly debug = this.#method('debug')
  readonly info = this.#method('info')
  readonly warn = this.#method('warning')
  readonly error = this.#method('error')
  readonly fatal = this.#method('fatal')

  /** Format records locally to avoid replacing the application's global LogTape configuration. */
  constructor(instanceId: string) {
    this.#instanceId = instanceId
    const level = getConfig().serverLogLevel
    const threshold = level === 'warn' ? 'warning' : level
    const output = getConsoleSink({
      formatter: this.#pretty ? getAnsiColorFormatter({ level: 'FULL' }) : getJsonLinesFormatter(),
      levelMap: { trace: 'debug', debug: 'debug', info: 'info', warning: 'info', error: 'info', fatal: 'info' },
    })

    this.#sink = withFilter(output, threshold === 'silent' ? null : threshold)
  }

  /** Keep the message literal even when it contains LogTape template markers. */
  #method(level: LogLevel): LogMethod {
    return (fields: string | Record<string, unknown>, message: string = '') => {
      const text = typeof fields === 'string' ? fields : message
      const instanceId = this.#instanceId
      const properties = typeof fields === 'string' ? { instanceId } : { ...fields, instanceId }

      this.#sink({
        category: ['seemsfine'],
        level,
        timestamp: Date.now(),
        rawMessage: text,
        message: this.#pretty ? [`${text} `, properties, ''] : [text],
        properties,
      })
    }
  }
}
