import { config } from '#config'
import { createLogger } from '#logging'
import { activeServer } from './active-server.ts'

let initialization: ReturnType<typeof createLogger> | undefined

/** Return the shared configuration without reading any settings until first use. */
export function getConfig() {
  return config
}

/** Report logging only after the selected backend is available. */
async function initializeLogger() {
  const logger = await createLogger()

  if (!config.serverSilentStartup) console.error('📝 logging configured')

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
