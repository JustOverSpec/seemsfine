import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { Domain, RequestContext } from '#middleware'
import type { ComparableFields } from '#web'
import type { Collection } from './collection.ts'
import type { FineServer } from './server.ts'
import { Controller } from '#controllers'
import { comparableFields, listResponse, parseJson, readListQuery, resourceResponse } from '#web'

export type ResourceAction = 'list' | 'create' | 'read' | 'update' | 'delete'

export type ResourceOptions<D extends Domain = Domain> = {
  /** Only an explicit true permits the action. The policy runs before reading the body, query or record. */
  authorize?: (c: RequestContext<D>, action: ResourceAction) => boolean | Promise<boolean>
}

/** Mount the collection's routes with a separate authorization decision for each operation. */
export function registerResource<D extends Domain>(
  app: FineServer<D>,
  collection: Collection,
  { authorize }: ResourceOptions<D> = {},
) {
  let comparable: ComparableFields | undefined
  const { path, controller } = collection
  const item = `${path}/:id` as const

  // Both the collection and every ID below it own a GET route.
  const parent = path.slice(0, path.lastIndexOf('/'))

  for (const route of app.routes) {
    if (route.method !== 'GET') continue
    if (
      route.path === path ||
      route.path === `${parent}/:id` ||
      route.path.slice(0, route.path.lastIndexOf('/')) === path
    ) {
      throw new TypeError(`Collection path ${path} is already in use`)
    }
  }

  /** Reject unapproved actions and missing tenant ownership before processing any input. */
  async function authorized(c: RequestContext<D>, action: ResourceAction) {
    if ((await authorize?.(c, action)) !== true) throw new HTTPException(403)
    Controller.scope(c)
  }

  app.post(path, async (c) => {
    await authorized(c, 'create')
    const body = await parseJson(c, z.unknown())
    const data = await controller.create(c, collection, body)

    return c.json(resourceResponse(await Controller.output(collection, data)), 201)
  })

  app.get(path, async (c) => {
    await authorized(c, 'list')
    const url = new URL(c.req.url)

    comparable ??= comparableFields(collection.schema, collection.queryFields)
    const query = readListQuery(url.searchParams, comparable)
    const result = await controller.list(c, collection, query)

    const records = await Promise.all(result.records.map((record) => Controller.output(collection, record)))

    return c.json(listResponse(url, query.page, { records, total: result.total }))
  })

  app.get(item, async (c) => {
    await authorized(c, 'read')
    const data = await controller.get(c, collection, c.req.param('id'))

    return c.json(resourceResponse(await Controller.output(collection, data)))
  })

  app.patch(item, async (c) => {
    await authorized(c, 'update')
    const body = await parseJson(c, z.unknown())
    const data = await controller.update(c, collection, c.req.param('id'), body)

    return c.json(resourceResponse(await Controller.output(collection, data)))
  })

  app.delete(item, async (c) => {
    await authorized(c, 'delete')
    await controller.delete(c, collection, c.req.param('id'))

    return c.body(null, 204)
  })
}
