import pino from 'pino'

import type pinoPretty from 'pino-pretty'

import type { LogFields, LoggerBackend, LogLevel } from '../logger.ts'
import { config } from '#services'

/** Use one configured Pino logger so JSON and pretty output honor the same severity threshold. */
export default class PinoBackend implements LoggerBackend {
  readonly #logger: pino.Logger

  /** FineLogger supplies the instance ID, so omit Pino's default process and host bindings. */
  constructor() {
    const options = { level: config.serverLogLevel, base: null }

    // Load the formatter on demand so JSON logging works without pino-pretty installed.
    if (config.serverLogFormat === 'pretty') {
      const pretty: typeof pinoPretty = require('pino-pretty')

      this.#logger = pino(options, pretty({ colorize: true, translateTime: 'SYS:standard' }))
    } else {
      this.#logger = pino(options)
    }
  }

  /** Pass fields directly to Pino so it can serialize errors and apply its native level filter. */
  log(level: LogLevel, fields: LogFields, message: string) {
    // Pino writes its severity before the fields, so a second level would mask it in JSON.
    delete fields.level
    this.#logger[level](fields, message)
  }
}
