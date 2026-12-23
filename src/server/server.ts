import { Hono } from 'hono'

import { config } from 'seemsfine/config'

export class FineServer extends Hono {
  readonly hostname = config.serverListenIp
  readonly port = config.serverListenPort
}
