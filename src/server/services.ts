import type { Datastore } from '#datastores'
import type { FineConfig } from '../config/config.ts'
import { FineLogger } from '#logging'
import { loadConfig } from '../config/config.ts'

/** Use a temporary guard so imports work before startup and initialized services need no proxy. */
function unavailableService<T extends object>(message: string): T {
  return new Proxy(Object.freeze({}) as T, {
    /** Fail on the first property read so callers know which initialization step they missed. */
    get() {
      throw new Error(message)
    },
  })
}

const closed = unavailableService<Datastore>('Await app.open() before accessing the datastore')

export let datastore = closed

/** Expose the connection only while its server is ready so new callers cannot acquire a closing datastore. */
export function setActiveDatastore(connection: Datastore = closed) {
  datastore = connection
}

const pendingConfig = unavailableService<FineConfig>(
  'Call initializeConfig() or await app.open() before reading config',
)

export let config = pendingConfig

/** Publish one frozen snapshot so all services see the same validated settings. */
export function initializeConfig() {
  if (config === pendingConfig) config = loadConfig()
}

export let log = unavailableService<FineLogger>('Await initializeLogger() or app.open() before using the logger')
let initialization: Promise<void> | undefined

/** Wait for the backend before announcing success so a failed import cannot produce a misleading startup report. */
async function loadLogger() {
  const configured = await FineLogger.create()

  if (!config.serverSilentStartup) console.error('📝 logging configured')

  log = configured
}

/** Share one startup attempt to avoid configuring the backend twice, and let callers retry after failure. */
export function initializeLogger() {
  initialization ??= loadLogger().catch((error) => {
    initialization = undefined

    throw error
  })

  return initialization
}
