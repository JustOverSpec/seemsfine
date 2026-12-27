import { initLogger, log } from 'evlog'

import { getConfig } from '#services'
import { loggerMethods } from '../logger.ts'

/** Evlog configuration is process-wide, so initialize it only for the selected backend. */
export function createEvlogLogger(instanceId: string) {
  const config = getConfig()
  const level = config.serverLogLevel

  initLogger({
    enabled: level !== 'silent',
    pretty: config.serverLogFormat === 'pretty',
    minLevel: level === 'silent' ? undefined : level,
    // Evlog ranks trace and debug equally. Sampling separates the two thresholds.
    sampling: { rates: { trace: level === 'trace' ? 100 : 0 } },
  })

  return loggerMethods((level) => (fields, message?: string) => {
    // Use the object form so messages are literal and fields stay structured.
    const event = typeof fields === 'string' ? { message: fields } : { ...fields, message }

    log[level]({ ...event, instanceId, level })
  })
}
