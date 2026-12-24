import { config } from '#config'
import { activeServer } from './active-server.ts'

let initialization: ReturnType<typeof initializeLogger> | undefined

/** Return the shared configuration without reading any settings until first use. */
export function getConfig() {
  return config
}

/** Report logging only after the selected backend is available. */
async function initializeLogger() {
  const silentStartup = config.serverSilentStartup
  // Logging providers read settings through #services, so load the factory only when the logger is requested.
  const { createLogger } = await import('#logging')
  const logger = await createLogger()

  if (!silentStartup) console.error('📝 logging configured')

  return logger
}

/** Share one logger initialization across concurrent callers and successive servers. */
export async function getLogger() {
  initialization ??= initializeLogger().catch((error) => {
    initialization = undefined

    throw error
  })

  return initialization
}

/** Return the server's active connection, throwing before open or after close. */
export function getDatastore() {
  if (!activeServer) throw new Error('Await app.open() before accessing the datastore')

  return activeServer.datastore
}
