import type { Datastore } from '#datastores'
import type { FineConfig } from '../config/config.ts'
import { FineLogger } from '#logging'
import { loadConfig } from '../config/config.ts'

/** Reject premature property reads without wrapping the actual service after startup. */
function unavailableService<T extends object>(message: string): T {
  return new Proxy(Object.freeze({}) as T, {
    /** Explain how to initialize the requested service. */
    get() {
      throw new Error(message)
    },
  })
}

const closed = unavailableService<Datastore>('Await app.open() before accessing the datastore')

export let datastore = closed

/** The owning FineServer publishes a ready connection and withdraws it before shutdown. */
export function setActiveDatastore(connection: Datastore = closed) {
  datastore = connection
}

const pendingConfig = unavailableService<FineConfig>(
  'Call initializeConfig() or await app.open() before reading config',
)

export let config = pendingConfig

/** Publish one frozen snapshot only after the entire environment validates. */
export function initializeConfig() {
  if (config === pendingConfig) config = loadConfig()
}

export let log = unavailableService<FineLogger>('Await initializeLogger() or app.open() before using the logger')
let initialization: Promise<void> | undefined

/** Report logging only after the selected backend is available. */
async function loadLogger() {
  const configured = await FineLogger.create()

  if (!config.serverSilentStartup) console.error('📝 logging configured')

  log = configured
}

/** Share one logger initialization across concurrent callers and successive servers. */
export function initializeLogger() {
  initialization ??= loadLogger().catch((error) => {
    initialization = undefined

    throw error
  })

  return initialization
}
