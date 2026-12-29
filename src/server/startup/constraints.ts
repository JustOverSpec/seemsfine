import type { Collection } from '#collections'
import type { Datastore, Relationship } from '#datastores'
import { uniqueConstraints } from '#collections'
import { config } from '#services'

/**
 * Check relationship support before changing any indexes. Install uniqueness rules for every
 * collection before enabling links so a failed setup cannot admit writes with only some rules in place.
 */
export async function installConstraints(
  datastore: Datastore,
  collections: Iterable<Collection>,
  tenants: Collection,
  relationships: ReadonlyMap<string, readonly Relationship[]>,
) {
  if (!datastore.enforceRelationships && Array.from(relationships.values()).some((rules) => rules.length)) {
    throw new TypeError('The datastore cannot enforce relationships')
  }

  if (config.deploymentMode === 'MULTI') await datastore.enforceUnique(tenants.name, uniqueConstraints(tenants))

  // Pass empty lists too so changes to a model can remove obsolete constraints.
  for (const collection of collections) {
    await datastore.enforceUnique(collection.name, uniqueConstraints(collection))
  }
  if (relationships.size) await datastore.enforceRelationships?.(relationships)
}
