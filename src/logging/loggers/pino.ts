import pino from 'pino'

import { config } from 'seemsfine/config'

import type { LoggerBackend, LogMethod } from '../backend.ts'

const pinoPretty = config.serverLogFormat === 'pretty' ? (await import('pino-pretty')).default : undefined

export class PinoLogger implements LoggerBackend {
  readonly trace: LogMethod
  readonly debug: LogMethod
  readonly info: LogMethod
  readonly warn: LogMethod
  readonly error: LogMethod
  readonly fatal: LogMethod

  /** Bind each method so callers can use it independently of the logger. */
  constructor(instanceId: string) {
    const options = { level: config.serverLogLevel, base: { instanceId } }
    const log = pinoPretty
      ? pino(options, pinoPretty({ colorize: true, translateTime: 'SYS:standard' }))
      : pino(options)

    this.trace = log.trace.bind(log)
    this.debug = log.debug.bind(log)
    this.info = log.info.bind(log)
    this.warn = log.warn.bind(log)
    this.error = log.error.bind(log)
    this.fatal = log.fatal.bind(log)
  }
}
