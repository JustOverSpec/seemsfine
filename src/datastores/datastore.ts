import type { Datastore } from './contract.ts'
import { config } from '#config'
import { createSqliteDatastore } from './sqlite/sqlite.ts'

/** Open the configured datastore. The caller must close it. */
export async function openDatastore(): Promise<Datastore> {
  switch (config.datastoreBackend) {
    case 'sqlite':
      return createSqliteDatastore()
  }
}
