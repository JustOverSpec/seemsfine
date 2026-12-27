import type { LoggerBackend } from './logger.ts'

/** Expose only the constructor so applications can type-check without installing every optional peer. */
declare const Backend: new () => LoggerBackend

export default Backend
