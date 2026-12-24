import { initLogger, log } from 'evlog'
import { config } from 'seemsfine/config'

import type { LoggerBackend, LogMethod } from '../backend.ts'

/** Evlog configuration is process-wide, so initialize it only for the selected backend. */
export function createEvlogLogger(instanceId: string): LoggerBackend {
  const level = config.serverLogLevel

  initLogger({
    enabled: level !== 'silent',
    pretty: config.serverLogFormat === 'pretty',
    minLevel: level === 'silent' ? undefined : level,
    // Evlog ranks trace and debug equally. Sampling separates the two thresholds.
    sampling: { rates: { trace: level === 'trace' ? 100 : 0 } },
  })

  /** Use the object form so messages are literal and fields stay structured. */
  function method(level: keyof LoggerBackend): LogMethod {
    return (fields: string | Record<string, unknown>, message?: string) => {
      const event = typeof fields === 'string' ? { message: fields } : { ...fields, message }

      log[level]({ ...event, instanceId, level })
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
