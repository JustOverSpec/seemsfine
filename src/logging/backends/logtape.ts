import { getAnsiColorFormatter, getConsoleSink, getJsonLinesFormatter, withFilter } from '@logtape/logtape'

import type { LoggerBackend } from '../logger.ts'
import { config } from '#services'

/** Format records locally to avoid replacing the application's global LogTape configuration. */
export function createLogTapeBackend(): LoggerBackend {
  const { serverLogFormat, serverLogLevel } = config
  const pretty = serverLogFormat === 'pretty'
  const threshold = serverLogLevel === 'warn' ? 'warning' : serverLogLevel
  const output = getConsoleSink({
    formatter: pretty ? getAnsiColorFormatter({ level: 'FULL' }) : getJsonLinesFormatter(),
    levelMap: { trace: 'debug', debug: 'debug', info: 'info', warning: 'info', error: 'info', fatal: 'info' },
  })
  const sink = withFilter(output, threshold === 'silent' ? null : threshold)

  return {
    /** Preserve literal template markers and include properties in pretty output. */
    write(level, properties, message) {
      sink({
        category: ['seemsfine'],
        level: level === 'warn' ? 'warning' : level,
        timestamp: Date.now(),
        rawMessage: message,
        message: pretty ? [`${message} `, properties, ''] : [message],
        properties,
      })
    },
  }
}
