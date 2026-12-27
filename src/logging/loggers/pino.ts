import pino from 'pino'

import type pinoPretty from 'pino-pretty'

import { config } from '#services'
import { loggerMethods } from '../logger.ts'

/** Bind Pino's native methods to the configured instance so they retain its level and formatter. */
export function createPinoLogger(instanceId: string, pretty?: typeof pinoPretty) {
  const options = { level: config.serverLogLevel, base: { instanceId } }
  const log = pretty ? pino(options, pretty({ colorize: true, translateTime: 'SYS:standard' })) : pino(options)

  return loggerMethods((level) => log[level].bind(log))
}
