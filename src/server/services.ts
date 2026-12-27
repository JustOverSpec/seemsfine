import type { FineConfig } from '../config/config.ts'
import type { Logger } from '../logging/logger.ts'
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

export let logger = unavailableService<Logger>('Await initializeLogger() or app.open() before using the logger')
let initialization: Promise<void> | undefined

/** Report logging only after the selected backend is available. */
async function loadLogger() {
  initializeConfig()
  // Logging providers read settings through #services, so load the factory only when the logger is requested.
  const { createLogger } = await import('#logging')
  const configured = await createLogger()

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
