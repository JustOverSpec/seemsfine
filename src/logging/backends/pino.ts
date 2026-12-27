import pino from 'pino'

import type pinoPretty from 'pino-pretty'

import type { LoggerBackend } from '../logger.ts'
import { config } from '#services'

/** FineLogger supplies the instance ID, so omit Pino's default process and host bindings. */
export function createPinoBackend(pretty?: typeof pinoPretty): LoggerBackend {
  const options = { level: config.serverLogLevel, base: null }
  const log = pretty ? pino(options, pretty({ colorize: true, translateTime: 'SYS:standard' })) : pino(options)

  return {
    /** Preserve Pino's native filtering and structured error serialization. */
    write(level, fields, message) {
      // Pino writes its severity before the fields, so a second level would mask it in JSON.
      delete fields.level
      log[level](fields, message)
    },
  }
}
