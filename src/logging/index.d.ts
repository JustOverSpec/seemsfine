import type { LoggerBackend } from './logger.ts'

export type { Logger } from './logger.ts'
export { FineLogger } from './logger.ts'

/** Keep optional backend imports out of the application's TypeScript dependency graph. */
export declare function createBackend(): Promise<LoggerBackend>
