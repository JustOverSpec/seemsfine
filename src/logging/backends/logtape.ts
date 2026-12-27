import type { Sink } from '@logtape/logtape'
import { getAnsiColorFormatter, getConsoleSink, getJsonLinesFormatter, withFilter } from '@logtape/logtape'

import type { LogFields, LoggerBackend, LogLevel } from '../logger.ts'
import { config } from '#services'

/** Filter and format framework events in a dedicated sink to leave application logs unaffected. */
export default class LogTapeBackend implements LoggerBackend {
  readonly #pretty = config.serverLogFormat === 'pretty'
  readonly #sink: Sink

  /** Format records locally to avoid replacing the application's global LogTape configuration. */
  constructor() {
    const level = config.serverLogLevel
    const threshold = level === 'warn' ? 'warning' : level
    const output = getConsoleSink({
      formatter: this.#pretty ? getAnsiColorFormatter({ level: 'FULL' }) : getJsonLinesFormatter(),
      levelMap: { trace: 'debug', debug: 'debug', info: 'info', warning: 'info', error: 'info', fatal: 'info' },
    })

    this.#sink = withFilter(output, threshold === 'silent' ? null : threshold)
  }

  /** Pass the message literally so braces survive formatting, and show structured fields in pretty output. */
  log(level: LogLevel, properties: LogFields, message: string) {
    this.#sink({
      category: ['seemsfine'],
      level: level === 'warn' ? 'warning' : level,
      timestamp: Date.now(),
      rawMessage: message,
      message: this.#pretty ? [`${message} `, properties, ''] : [message],
      properties,
    })
  }
}
