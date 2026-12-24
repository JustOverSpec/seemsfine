import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

import type { FineDomain, FineRequestVariables } from '#middleware'
import type { ComparableFields } from '#web'
import type { FineResource, ResourceModel } from './resource.ts'
import type { FineServer } from './server.ts'
import { comparableFields, listPage, listResponse, parseJson, readListQuery, resourceResponse } from '#web'

type ResourceEnv<D extends FineDomain> = { Variables: FineRequestVariables & { domain: D | undefined } }

export type ResourceAction = 'list' | 'create' | 'read' | 'update' | 'delete'

export type ResourceOptions<D extends FineDomain = FineDomain> = {
  /** Only an explicit true permits the action. The policy runs before reading the body, query or record. */
  authorize?: (c: Context<ResourceEnv<D>>, action: ResourceAction) => boolean | Promise<boolean>
}

/** Mount the model's routes with a separate authorization decision for each operation. */
export function registerResource<D extends FineDomain, M extends ResourceModel>(
  app: FineServer<D>,
  resource: FineResource<M>,
  { authorize }: ResourceOptions<D> = {},
) {
  let comparable: ComparableFields | undefined
  const path = `/${resource.name}`
  const item = `${path}/:id` as const

  /** Resolve ownership only from the registered domain, never the request body. */
  async function authorized(c: Context<ResourceEnv<D>>, action: ResourceAction) {
    if ((await authorize?.(c, action)) !== true) throw new HTTPException(403)
    if (app.config.deploymentMode === 'SOLO') return resource
    const tenantId = c.get('domain')?.tenantId

    if (typeof tenantId !== 'string' || !tenantId.trim()) throw new HTTPException(403)

    return resource.forTenant(tenantId)
  }

  app.post(path, async (c) => {
    const records = await authorized(c, 'create')
    // The resource validates the full record after applying its managed fields.
    const body = (await parseJson(c, z.unknown())) as Parameters<typeof resource.create>[0]

    return c.json(resourceResponse(await records.create(body)), 201)
  })
  app.get(path, async (c) => {
    const collection = await authorized(c, 'list')
    const url = new URL(c.req.url)

    comparable ??= comparableFields(resource.model)
    const query = readListQuery(url.searchParams, comparable)
    const result = await collection.list(listPage(query))

    return c.json(listResponse(url, query.page, result))
  })
  app.get(item, async (c) => {
    const records = await authorized(c, 'read')

    return c.json(resourceResponse(await records.get(c.req.param('id'))))
  })
  app.patch(item, async (c) => {
    const records = await authorized(c, 'update')
    const body = (await parseJson(c, z.unknown())) as Parameters<typeof resource.update>[1]

    return c.json(resourceResponse(await records.update(c.req.param('id'), body)))
  })
  app.delete(item, async (c) => {
    const records = await authorized(c, 'delete')

    await records.delete(c.req.param('id'))

    return c.body(null, 204)
  })
}
