import { getAnsiColorFormatter, getConsoleSink, getJsonLinesFormatter, withFilter } from '@logtape/logtape'

import { getConfig } from '#services'
import { loggerMethods } from '../logger.ts'

/** Format records locally to avoid replacing the application's global LogTape configuration. */
export function createLogTapeLogger(instanceId: string) {
  const { serverLogFormat, serverLogLevel } = getConfig()
  const pretty = serverLogFormat === 'pretty'
  const threshold = serverLogLevel === 'warn' ? 'warning' : serverLogLevel
  const output = getConsoleSink({
    formatter: pretty ? getAnsiColorFormatter({ level: 'FULL' }) : getJsonLinesFormatter(),
    levelMap: { trace: 'debug', debug: 'debug', info: 'info', warning: 'info', error: 'info', fatal: 'info' },
  })
  const sink = withFilter(output, threshold === 'silent' ? null : threshold)

  return loggerMethods((level) => (fields, message: string = '') => {
    // Keep the message literal even when it contains LogTape template markers.
    const text = typeof fields === 'string' ? fields : message
    const properties = typeof fields === 'string' ? { instanceId } : { ...fields, instanceId }

    sink({
      category: ['seemsfine'],
      level: level === 'warn' ? 'warning' : level,
      timestamp: Date.now(),
      rawMessage: text,
      message: pretty ? [`${text} `, properties, ''] : [text],
      properties,
    })
  })
}
