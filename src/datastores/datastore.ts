import { config } from 'seemsfine/config'

import type { DatastoreBackend } from './backend.ts'
import { createSqliteDatastore } from './sqlite/sqlite.ts'

/** Open the configured datastore. The caller must close it. */
export function openDatastore(): DatastoreBackend {
  switch (config.datastoreBackend) {
    case 'sqlite':
      return createSqliteDatastore()
  }
}
