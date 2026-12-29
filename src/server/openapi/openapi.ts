import { z } from 'zod'

import type { ApplicationDescription } from '../server.ts'
import type { Entry } from './collection.ts'
import type { Schema } from './schemas.ts'
import { ErrorResponse, ResponseLinks, ResponseMeta } from '#web/response'
import { describePaths, describeRead } from './collection.ts'
import { describeComponent } from './schemas.ts'

type OpenApiOptions = { title?: string; version?: string; origin?: string }

/**
 * Prepare schemas and operations once per opening. Assign unique component keys before resolving
 * inclusions so forward references work and names like order-items and order_items stay distinct.
 *
 * Return a function that supplies the origin later. The HTTP route can then serve different hosts
 * without repeating Zod introspection, while offline callers use the same operations and schemas.
 */
export function prepareOpenApi(description: ApplicationDescription, options: Omit<OpenApiOptions, 'origin'> = {}) {
  const paths: Record<string, object> = {}
  const schemas: Record<string, Schema> = {
    errors: describeComponent('errors', z.toJSONSchema(ErrorResponse)),
    links: describeComponent('links', z.toJSONSchema(ResponseLinks)),
    meta: describeComponent('meta', z.toJSONSchema(ResponseMeta)),
  }

  const used = new Set<string>()
  const entries = new Map<string, Entry>()
  const collections = [...description.collections]

  if (description.deploymentMode === 'MULTI' && description.tenants) collections.push(description.tenants)

  for (const collection of collections) {
    let key = collection.name.replace(/\W/g, '_')

    // Disambiguate normalized names so generated clients keep both operations and their corresponding schemas.
    while (used.has(key)) key += '_'
    used.add(key)
    const output = describeComponent(`${key}_record`, collection.output)

    entries.set(collection.name, { collection, key, output })
    schemas[`${key}_create`] = describeComponent(`${key}_create`, collection.create)
    schemas[`${key}_update`] = describeComponent(`${key}_update`, collection.update)
    schemas[`${key}_record`] = output
  }

  // Emit all record components first because a collection can refer to a later registration.
  for (const entry of entries.values()) {
    const selectors = describeRead(entry, entries, schemas)

    Object.assign(paths, describePaths(entry.collection, entry.key, description, selectors))
  }

  const document = {
    openapi: '3.1.0',
    info: { title: options.title ?? 'SeemsFine', version: options.version ?? 'unversioned' },
    components: { schemas },
  }
  const routes = Object.entries(paths)
  const { deploymentMode, deploymentDomain } = description
  const management = deploymentMode === 'MULTI' ? description.tenants?.path : undefined

  /**
   * Set servers on fresh path items so requests cannot overwrite one another's URLs. Solo can use
   * the request origin directly. In Multi the document comes from the docs host, so keep only its
   * scheme and port. Use the deployment host for /tenants and the tenant host for /tenant and data.
   */
  return function forOrigin(origin?: string) {
    const url = origin ? new URL(origin) : undefined
    const domain = `${deploymentDomain}${url?.port ? `:${url.port}` : ''}`
    const protocol = url?.protocol ?? 'https:'
    const deployment = [{ url: `${protocol}//deployment.${domain}` }]
    const application =
      deploymentMode === 'MULTI'
        ? [{ url: `${protocol}//{tenant}.${domain}`, variables: { tenant: { default: 'tenant1' } } }]
        : [{ url: url?.origin ?? '/' }]
    const paths: Record<string, object> = {}

    for (const [path, item] of routes) {
      paths[path] = { ...item, servers: path === management ? deployment : application }
    }

    return { ...document, paths }
  }
}

/** Build a standalone document from an application snapshot so tools need no live database. */
export function createOpenApi(description: ApplicationDescription, options: OpenApiOptions = {}) {
  return prepareOpenApi(description, options)(options.origin)
}
