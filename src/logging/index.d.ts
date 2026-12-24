import type { Logger } from './logger.ts'

/** Keep optional backend imports out of the application's TypeScript dependency graph. */
export declare function createLogger(): Promise<Logger>
