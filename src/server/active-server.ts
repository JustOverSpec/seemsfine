import type { Datastore } from '#datastores'
import { ConfigurationError } from '#errors'

type Server = { readonly datastore: Datastore }

// Keep lifecycle changes internal while services can read the active server's readiness-checked getter.
export let activeServer: Server | undefined

/** Reserve the process before startup can yield to another server. */
export function claimServer(server: Server) {
  if (activeServer && activeServer !== server) {
    throw new ConfigurationError(500, 'Close the active FineServer before opening another')
  }

  activeServer = server
}

/** Free the reservation after a failed startup or completed shutdown. */
export function releaseServer(server: Server) {
  if (activeServer === server) activeServer = undefined
}
