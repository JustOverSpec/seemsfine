import { createLogger } from '#logging'

let initialization: ReturnType<typeof createLogger> | undefined

/** Share one initialization across callers, including servers starting concurrently. */
export async function getLogger() {
  initialization ??= createLogger().catch((error) => {
    initialization = undefined

    throw error
  })

  return initialization
}
