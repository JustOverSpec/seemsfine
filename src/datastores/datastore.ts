import type { Datastore } from './contract.ts'
import { getConfig } from '#services'
import { createSqliteDatastore } from './sqlite/sqlite.ts'

/** Open the configured datastore. The caller must close it. */
export async function openDatastore(): Promise<Datastore> {
  switch (getConfig().datastoreBackend) {
    case 'sqlite':
      return createSqliteDatastore()
  }
}
