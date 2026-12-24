import { Hono } from 'hono'

import type { FineRequestVariables } from 'seemsfine/middleware'
import { config } from 'seemsfine/config'
import { requestContext } from 'seemsfine/middleware'

import { handleError, handleNotFound } from './errors/error-handler.ts'
import { logger } from './services.ts'

export class FineServer extends Hono<{ Variables: FineRequestVariables }> {
  readonly hostname = config.serverListenIp
  readonly port = config.serverListenPort

  /** Install defaults while preserving Hono's constructor options and handler overrides. */
  constructor(options?: ConstructorParameters<typeof Hono>[0]) {
    super(options)
    this.onError(handleError)
    this.notFound(handleNotFound)
    this.use(requestContext(logger))
  }
}
