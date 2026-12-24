import { config } from 'seemsfine/config'

import type { Datastore } from './contract.ts'
import { createSqliteDatastore } from './sqlite/sqlite.ts'

/** Open the configured datastore. The caller must close it. */
export async function openDatastore(): Promise<Datastore> {
  switch (config.datastoreBackend) {
    case 'sqlite':
      return createSqliteDatastore()
  }
}
