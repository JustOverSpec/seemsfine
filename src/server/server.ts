import { Hono } from 'hono'

import { config } from 'seemsfine/config'

import { handleError, handleNotFound } from './errors/error-handler.ts'

export class FineServer extends Hono {
  readonly hostname = config.serverListenIp
  readonly port = config.serverListenPort

  /** Install defaults while preserving Hono's constructor options and handler overrides. */
  constructor(options?: ConstructorParameters<typeof Hono>[0]) {
    super(options)
    this.onError(handleError)
    this.notFound(handleNotFound)
  }
}
