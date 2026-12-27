import { initLogger, log } from 'evlog'

import type { LoggerBackend } from '../logger.ts'
import { config } from '#services'

/** Evlog configuration is process-wide, so initialize it only for the selected backend. */
export function createEvlogBackend(): LoggerBackend {
  const level = config.serverLogLevel

  initLogger({
    enabled: level !== 'silent',
    pretty: config.serverLogFormat === 'pretty',
    minLevel: level === 'silent' ? undefined : level,
    // Evlog ranks trace and debug equally. Sampling separates the two thresholds.
    sampling: { rates: { trace: level === 'trace' ? 100 : 0 } },
  })

  return {
    /** Use the object form so messages are literal and fields stay structured. */
    write(level, fields, message) {
      log[level]({ ...fields, message, level })
    },
  }
}
