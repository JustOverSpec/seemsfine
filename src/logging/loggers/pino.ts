import pino from 'pino'

import type pinoPretty from 'pino-pretty'

import type { Logger, LogMethod } from '../logger.ts'
import { getConfig } from '#services'

export class PinoLogger implements Logger {
  readonly trace: LogMethod
  readonly debug: LogMethod
  readonly info: LogMethod
  readonly warn: LogMethod
  readonly error: LogMethod
  readonly fatal: LogMethod

  /** Bind each level to its Pino instance so callers can use the methods independently. */
  constructor(instanceId: string, pretty?: typeof pinoPretty) {
    const options = { level: getConfig().serverLogLevel, base: { instanceId } }
    const log = pretty ? pino(options, pretty({ colorize: true, translateTime: 'SYS:standard' })) : pino(options)

    this.trace = log.trace.bind(log)
    this.debug = log.debug.bind(log)
    this.info = log.info.bind(log)
    this.warn = log.warn.bind(log)
    this.error = log.error.bind(log)
    this.fatal = log.fatal.bind(log)
  }
}
