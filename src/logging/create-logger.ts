import type { Logger } from './logger.ts'
import { getConfig } from '#services'

// Check only the peer itself so errors inside installed packages still reach the caller unchanged.
function requirePeer(name: string) {
  try {
    import.meta.resolve(name)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error(`Missing logging dependency ${name}. Install it with bun add ${name}`, { cause: error })
    }

    throw error
  }
}

/** Create the configured application logger with this process's instance ID. */
export async function createLogger(): Promise<Logger> {
  const config = getConfig()
  const instanceId = crypto.randomUUID()

  switch (config.serverLogLibrary) {
    case 'pino': {
      requirePeer('pino')
      const pretty = config.serverLogFormat === 'pretty'

      if (pretty) requirePeer('pino-pretty')

      const { createPinoLogger } = await import('./loggers/pino.ts')
      const formatter = pretty ? (await import('pino-pretty')).default : undefined

      return createPinoLogger(instanceId, formatter)
    }
    case 'logtape': {
      requirePeer('@logtape/logtape')

      const { createLogTapeLogger } = await import('./loggers/logtape.ts')

      return createLogTapeLogger(instanceId)
    }
    case 'evlog': {
      requirePeer('evlog')

      const { createEvlogLogger } = await import('./loggers/evlog.ts')

      return createEvlogLogger(instanceId)
    }
  }
}
