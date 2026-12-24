import { initLogger, log } from 'evlog'

import type { Logger, LogMethod } from '../logger.ts'
import { getConfig } from '#services'

export class EvlogLogger implements Logger {
  readonly #instanceId: string

  readonly trace = this.#method('trace')
  readonly debug = this.#method('debug')
  readonly info = this.#method('info')
  readonly warn = this.#method('warn')
  readonly error = this.#method('error')
  readonly fatal = this.#method('fatal')

  /** Evlog configuration is process-wide, so initialize it only for the selected backend. */
  constructor(instanceId: string) {
    this.#instanceId = instanceId
    const config = getConfig()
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
  #method(level: keyof Logger): LogMethod {
    return (fields: string | Record<string, unknown>, message?: string) => {
      const event = typeof fields === 'string' ? { message: fields } : { ...fields, message }

      log[level]({ ...event, instanceId: this.#instanceId, level })
    }
  }
}
