import type { LogLevel } from '@logtape/logtape'
import { getAnsiColorFormatter, getConsoleSink, getJsonLinesFormatter, withFilter } from '@logtape/logtape'
import { config } from 'seemsfine/config'

import type { LoggerBackend, LogMethod } from '../backend.ts'

/** Format records locally to avoid replacing the application's global LogTape configuration. */
export function createLogTapeLogger(instanceId: string): LoggerBackend {
  const threshold = config.serverLogLevel === 'warn' ? 'warning' : config.serverLogLevel
  const pretty = config.serverLogFormat === 'pretty'
  const output = getConsoleSink({
    formatter: pretty ? getAnsiColorFormatter({ level: 'FULL' }) : getJsonLinesFormatter(),
    levelMap: { trace: 'debug', debug: 'debug', info: 'info', warning: 'info', error: 'info', fatal: 'info' },
  })
  const sink = withFilter(output, threshold === 'silent' ? null : threshold)

  /** Keep the message literal even when it contains LogTape template markers. */
  function method(level: LogLevel): LogMethod {
    return (fields: string | Record<string, unknown>, message: string = '') => {
      const text = typeof fields === 'string' ? fields : message
      const properties = typeof fields === 'string' ? { instanceId } : { ...fields, instanceId }

      sink({
        category: ['seemsfine'],
        level,
        timestamp: Date.now(),
        rawMessage: text,
        message: pretty ? [`${text} `, properties, ''] : [text],
        properties,
      })
    }
  }

  return {
    trace: method('trace'),
    debug: method('debug'),
    info: method('info'),
    warn: method('warning'),
    error: method('error'),
    fatal: method('fatal'),
  }
}
