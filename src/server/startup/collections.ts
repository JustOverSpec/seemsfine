import type { Collection } from '#collections'
import { config } from '#services'

/**
 * Prepare both paths before registering either handler. For example, an existing
 * /orders/:id route could otherwise capture a new /orders/recent list.
 */
export function prepareCollectionPaths(
  { name, path, deletable }: Collection,
  collections: ReadonlyMap<string, Collection>,
  routes: readonly { method: string; path: string }[],
  reservedName: string,
) {
  // Reserve the name in both modes so a Solo collection cannot replace the tenant index in a shared database.
  if (name === reservedName) throw new TypeError(`Collection ${name} is reserved`)
  if (collections.has(name)) throw new TypeError(`Collection ${name} is already registered`)

  // Check both paths for overlap because a parameter can match a literal segment or another parameter.
  const itemPath = `${path}/:id` as const

  checkRoute(routes, 'GET', path)
  checkRoute(routes, 'GET', itemPath)
  checkRoute(routes, 'POST', path)
  checkRoute(routes, 'PATCH', itemPath)
  if (deletable) checkRoute(routes, 'DELETE', itemPath)

  return { path, itemPath }
}

/** Reject collisions with Multi management routes so offline documents match what can actually start. */
export function checkReservedPaths(routes: Iterable<{ path: string }>, kind: 'Collection' | 'Action') {
  if (config.deploymentMode === 'SOLO') return

  for (const { path } of routes) {
    if (path === '/tenant' || path === '/tenants') throw new TypeError(`${kind} path ${path} is reserved`)
  }
}

/** Compare only matching methods because a literal segment can also match a parameter. */
export function checkRoute(routes: readonly { method: string; path: string }[], method: string, path: string) {
  const parts = path.split('/')

  for (const route of routes) {
    if (route.method !== method) continue
    const existing = route.path.split('/')

    if (
      parts.length === existing.length &&
      parts.every((part, i) => part === existing[i] || part.startsWith(':') || existing[i]?.startsWith(':'))
    )
      throw new TypeError(`${method} path ${path} is already in use`)
  }
}
