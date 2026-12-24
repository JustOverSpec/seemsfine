import pino from 'pino'

import { config } from 'seemsfine/config'

import type { LoggerBackend } from '../backend.ts'

// Load the optional formatter only for a pretty-printing Pino logger.
export async function createPinoLogger(instanceId: string): Promise<LoggerBackend> {
  const pinoPretty = config.serverLogFormat === 'pretty' ? (await import('pino-pretty')).default : undefined
  const options = { level: config.serverLogLevel, base: { instanceId } }
  const log = pinoPretty ? pino(options, pinoPretty({ colorize: true, translateTime: 'SYS:standard' })) : pino(options)

  return {
    trace: log.trace.bind(log),
    debug: log.debug.bind(log),
    info: log.info.bind(log),
    warn: log.warn.bind(log),
    error: log.error.bind(log),
    fatal: log.fatal.bind(log),
  }
}
