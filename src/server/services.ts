import type { FineConfig } from '../config/config.ts'
import { FineLogger } from '#logging'
import { loadConfig } from '../config/config.ts'
import { unavailableService } from './active-server.ts'

export { datastore } from './active-server.ts'

const pendingConfig = unavailableService<FineConfig>(
  'Call initializeConfig() or await app.open() before reading config',
)

export let config = pendingConfig

/** Publish one frozen snapshot only after the entire environment validates. */
export function initializeConfig() {
  if (config === pendingConfig) config = loadConfig()
}

export let logger = unavailableService<FineLogger>('Await initializeLogger() or app.open() before using the logger')
let initialization: Promise<void> | undefined

/** Report logging only after the selected backend is available. */
async function loadLogger() {
  const configured = await FineLogger.create()

  if (!config.serverSilentStartup) console.error('📝 logging configured')

  logger = configured
}

/** Share one logger initialization across concurrent callers and successive servers. */
export function initializeLogger() {
  initialization ??= loadLogger().catch((error) => {
    initialization = undefined

    throw error
  })

  return initialization
}
