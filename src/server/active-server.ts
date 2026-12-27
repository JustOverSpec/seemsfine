import type { Datastore } from '#datastores'
import { ConfigurationError } from '#errors'

/** Reject premature property reads without wrapping the actual service after startup. */
export function unavailableService<T extends object>(message: string): T {
  return new Proxy(Object.freeze({}) as T, {
    /** Explain how to initialize the requested service. */
    get() {
      throw new Error(message)
    },
  })
}

type Server = { readonly datastore: Datastore }

const closed = unavailableService<Datastore>('Await app.open() before accessing the datastore')
let activeServer: Server | undefined

export let datastore = closed

/** Publish only a ready connection and revoke it synchronously when its server starts closing. */
export function setActiveDatastore(server: Server, connection?: Datastore) {
  if (activeServer === server) datastore = connection ?? closed
}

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
