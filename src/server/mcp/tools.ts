import { z } from 'zod'

import type { Tool } from '@modelcontextprotocol/server'

import type { CollectionDescription } from '#collections'
import type { RegisteredAction } from '../action.ts'
import type { ApplicationDescription } from '../server.ts'
import { Page } from '#collections/list-query'
import { filterOperators } from '#datastores/datastore'

const methods = { create: 'POST', get: 'GET', list: 'GET', update: 'PATCH', delete: 'DELETE' } as const

type McpOperation = keyof typeof methods

const operations = Object.keys(methods) as McpOperation[]

export type RegistrationOptions = {
  mcp?: boolean
  mcpOperations?: readonly McpOperation[]
}

const scalar = z.union([z.string(), z.number(), z.boolean()])
const comparisons = z.record(z.string(), scalar).refine((bounds) => Object.keys(bounds).length > 0)
const noArguments = z.strictObject({})
const selection = z.strictObject({
  fields: z.array(z.string().regex(/^[^,]+$/)).optional(),
})
const listing = selection.extend({
  sort: z.string().optional(),
  page: Page.partial().strict().optional(),
  filter: z.record(z.string(), z.union([scalar, comparisons])).optional(),
})

export type Endpoint = {
  method: string
  path: string
  query?: z.ZodType<z.output<typeof listing> & { include?: string[] }>
}

/** Advertise selectors without duplicating the HTTP layer's validation of fields or comparisons. */
function describeQuery(query: z.ZodType, collection: CollectionDescription) {
  const schema = z.toJSONSchema(query)
  const properties = schema.properties ?? {}
  const fields = Object.keys(collection.output.properties ?? {})
  const names = Object.keys(collection.queryFields).join(', ')

  if (properties.fields && fields.length) properties.fields = { type: 'array', items: { type: 'string', enum: fields } }
  if (properties.sort)
    properties.sort = { type: 'string', description: `Comma-separated fields, prefix - for descending: ${names}` }
  if (typeof properties.filter === 'object') {
    const groups = Map.groupBy(Object.entries(collection.queryFields), ([, type]) => filterOperators(type).join(', '))
    const rules = Array.from(
      groups,
      ([operators, entries]) => `${operators}: ${entries.map(([name]) => name).join(', ')}`,
    )

    properties.filter.description = `Filter by value or operator. ${rules.join('. ')}`
  }

  return schema
}

/** Publish only operations backed by routes, preserving model descriptions from the shared snapshot. */
export function prepareTools(
  description: ApplicationDescription,
  registrations: ReadonlyMap<string, RegistrationOptions>,
  actions: ReadonlyMap<string, RegisteredAction>,
) {
  const tools: Tool[] = []
  const endpoints = new Map<string, Endpoint>()

  for (const collection of description.collections) {
    const { mcp = true, mcpOperations } = registrations.get(collection.name) ?? {}

    const selected = mcpOperations ?? operations

    if (
      typeof mcp !== 'boolean' ||
      (mcpOperations !== undefined &&
        (!mcp ||
          !Array.isArray(mcpOperations) ||
          !mcpOperations.length ||
          new Set(mcpOperations).size !== mcpOperations.length ||
          mcpOperations.some((op) => !operations.includes(op) || (op === 'delete' && !collection.deletable))))
    )
      throw new TypeError(`Invalid MCP selection for ${collection.name}`)
    if (!mcp) continue

    const aliases = collection.relationships.flatMap(({ alias, target }) => {
      const options = registrations.get(target)

      return alias && options && options.mcp !== false && (options.mcpOperations?.includes('get') ?? true)
        ? [alias]
        : []
    })
    const reads = {
      get: selection,
      list: listing,
    }

    for (const operation of selected) {
      if (operation === 'delete' && !collection.deletable) continue
      let query: Endpoint['query']

      if (operation === 'get' || operation === 'list') {
        const read = reads[operation]

        query = aliases.length ? read.extend({ include: z.array(z.enum(aliases)).optional() }) : read
      } else if (operation === 'delete') query = noArguments
      const schema =
        operation === 'create' || operation === 'update'
          ? collection[operation]
          : query && describeQuery(query, collection)
      const path = operation === 'create' || operation === 'list' ? collection.path : `${collection.path}/:id`
      const ids = path
        .split('/')
        .filter((part) => part.startsWith(':'))
        .map((part) => part.slice(1))
      const properties = { ...schema?.properties }

      for (const id of ids) properties[id] = { type: 'string', format: 'uuid' }

      const name = `${collection.name}_${operation}`

      endpoints.set(name, { method: methods[operation], path, query })
      tools.push({
        name,
        description: collection.output.description,
        // Zod emits recursive JSON Schema while the SDK bounds the depth of its JSON value type.
        inputSchema: {
          ...schema,
          type: 'object',
          properties,
          required: [...ids, ...(schema?.required ?? [])],
          additionalProperties: false,
        } as Tool['inputSchema'],
      })
    }
  }

  for (const { name, input, method, path } of description.actions) {
    const { mcp = true } = actions.get(name) ?? {}

    if (typeof mcp !== 'boolean') throw new TypeError(`Invalid MCP selection for ${name}`)
    if (!mcp) continue
    if (tools.some((tool) => tool.name === name)) throw new TypeError(`Duplicate MCP tool ${name}`)
    endpoints.set(name, { method, path })
    tools.push({ name, description: input.description, inputSchema: input as Tool['inputSchema'] })
  }

  return { tools, endpoints }
}
