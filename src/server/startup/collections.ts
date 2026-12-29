import type { Collection } from '#collections'
import { config } from '#services'

/**
 * Prepare both paths before registering either handler. For example, an existing
 * /orders/:id route could otherwise capture a new /orders/recent list.
 */
export function prepareCollectionPaths(
  { name, path }: Collection,
  collections: ReadonlyMap<string, Collection>,
  routes: readonly { method: string; path: string }[],
  reservedName: string,
) {
  // Reserve the name in both modes so a Solo collection cannot replace the tenant index in a shared database.
  if (name === reservedName) throw new TypeError(`Collection ${name} is reserved`)
  if (collections.has(name)) throw new TypeError(`Collection ${name} is already registered`)

  // Check both paths for overlap because a parameter can match a literal segment or another parameter.
  const itemPath = `${path}/:id` as const
  const paths = [path.split('/'), itemPath.split('/')]

  for (const route of routes) {
    if (route.method !== 'GET') continue
    const existing = route.path.split('/')

    for (const parts of paths) {
      if (
        parts.length === existing.length &&
        parts.every(
          (part, index) => part === existing[index] || part.startsWith(':') || existing[index]?.startsWith(':'),
        )
      )
        throw new TypeError(`Collection path ${path} is already in use`)
    }
  }

  return { path, itemPath }
}

/** Reject collisions with Multi management routes so offline documents match what can actually start. */
export function checkReservedPaths(collections: Iterable<Collection>) {
  if (config.deploymentMode === 'SOLO') return

  for (const { path } of collections) {
    if (path === '/tenant' || path === '/tenants') throw new TypeError(`Collection path ${path} is reserved`)
  }
}
