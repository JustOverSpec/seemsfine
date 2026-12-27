import type { LoggerBackend } from './logger.ts'
import { config } from '#services'

export type { Logger } from './logger.ts'
export { FineLogger } from './logger.ts'

// Check only the peer itself so errors inside installed packages still reach the caller unchanged.
function assertDependencyInstalled(name: string) {
  try {
    import.meta.resolve(name)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error(`Missing logging dependency ${name}. Install it with bun add ${name}`, { cause: error })
    }

    throw error
  }
}

/** Import only the selected backend so applications need no other logging dependencies. */
export async function createBackend(): Promise<LoggerBackend> {
  switch (config.serverLogLibrary) {
    case 'pino': {
      assertDependencyInstalled('pino')
      const pretty = config.serverLogFormat === 'pretty'

      if (pretty) assertDependencyInstalled('pino-pretty')

      const { createPinoBackend } = await import('./backends/pino.ts')
      const formatter = pretty ? (await import('pino-pretty')).default : undefined

      return createPinoBackend(formatter)
    }
    case 'logtape': {
      assertDependencyInstalled('@logtape/logtape')

      const { createLogTapeBackend } = await import('./backends/logtape.ts')

      return createLogTapeBackend()
    }
    case 'evlog': {
      assertDependencyInstalled('evlog')

      const { createEvlogBackend } = await import('./backends/evlog.ts')

      return createEvlogBackend()
    }
  }
}
