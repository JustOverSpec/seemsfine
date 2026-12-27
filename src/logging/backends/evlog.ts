import { initLogger, log } from 'evlog'

import type { LogFields, LoggerBackend, LogLevel } from '../logger.ts'
import { config } from '#services'

/** Forward events to evlog’s process-wide logger so they share its output format and sampling rules. */
export default class EvlogBackend implements LoggerBackend {
  /** Evlog configuration is process-wide, so initialize it only for the selected backend. */
  constructor() {
    const level = config.serverLogLevel

    initLogger({
      enabled: level !== 'silent',
      pretty: config.serverLogFormat === 'pretty',
      minLevel: level === 'silent' ? undefined : level,
      // Evlog ranks trace and debug equally. Sampling separates the two thresholds.
      sampling: { rates: { trace: level === 'trace' ? 100 : 0 } },
    })
  }

  /** Use the object form so messages are literal and fields stay structured. */
  log(level: LogLevel, fields: LogFields, message: string) {
    log[level]({ ...fields, message, level })
  }
}
