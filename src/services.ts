// Keep the datastore setter private to the server so callers cannot replace the active connection.
export { config, datastore, initializeConfig, initializeLogger, log } from './server/services.ts'
