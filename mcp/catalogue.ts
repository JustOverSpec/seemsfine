import { readFileSync } from 'node:fs'

const topics = {
  initialization: {
    example: 'crud',
    page: 'server',
    heading: 'Open and dispatch',
    summary: 'Start a FineServer, register collections and actions, or find root imports in docs.',
    reference: `import { FineServer } from 'seemsfine'
new FineServer(options?) → app. See docs for all root exports.
app.register(collection, options?) and app.action(declaration) before await app.open(). Default-export the opened app for Bun or await app.close() after in-process requests. Set FINE_SERVER_LISTEN_IP=127.0.0.1 and FINE_SERVER_LISTEN_PORT=3000 before opening. Default logging requires @logtape/logtape.`,
  },
  collections: {
    example: 'crud',
    page: 'collections',
    heading: 'CollectionOptions',
    summary: 'Register a Collection for model-backed CRUD.',
    reference: `import { Collection } from 'seemsfine'
import { Resource, NamedResource } from 'seemsfine/models'
new Collection({ name, schema, controller?, path?, parent?, references?, deletable? })
app.register(collection, options?) supplies CRUD, validation, storage and OpenAPI. Use controller overrides for business rules.
Set mcpOperations: ['list', 'get'] or mcp: false in registration options to limit application tools, not HTTP access.`,
  },
  crud: {
    example: 'crud',
    page: 'http',
    heading: 'Routes',
    summary: 'Create, list, filter, sort, page, read, update or delete records over HTTP.',
    reference: `import { Collection } from 'seemsfine'
app.register(collection) → POST and GET /name, GET and PATCH /name/{id}, DELETE only with deletable: true. Send plain JSON, read data or errors. For pagination use page[number] and page[size], plus filter[field], sort, fields and include.`,
  },
  controllers: {
    example: 'controllers',
    page: 'controllers',
    heading: 'Methods',
    summary: 'Override Controller methods for business rules or make scoped direct calls.',
    reference: `import type { RequestContext } from 'seemsfine'
import type { ParentIds, QueryInput } from 'seemsfine/controllers'
import { Controller } from 'seemsfine/controllers'
Static createInput and updateInput narrow writes with Zod objects. Static omit hides fields on registered responses.
Extend Controller<typeof Model>. Check rules before super and forward parents. Await collection.controller methods. List returns { records, total }. c: RequestContext, input: unknown on writes, parents: ParentIds = {}. QueryInput accepts { filters: [{ field, operator: 'gte', value }], sort: [{ field, descending: true }], page: { number, size } }. Direct calls can return hidden fields.`,
  },
  relationships: {
    example: 'relationships',
    page: 'collections',
    heading: 'Parent and reference checks',
    summary: 'Declare parents, nested paths, foreign keys, references and deletion policies.',
    reference: `import { Collection } from 'seemsfine'
new Collection({ name, schema, parent: shops, references: { artistId: artists } })
Register all targets. Parent IDs come from the URL. References require UUID fields. Use include=artist to expand a visible link.`,
  },
  validation: {
    example: 'crud',
    page: 'models',
    heading: 'Writes and refinements',
    summary: 'Define Zod models with defaults, unique constraints and pure refinements.',
    reference: `import { z } from 'zod'
import { Resource } from 'seemsfine/models'
Resource.extend(shape) → model. For unique fields use .meta({ constraints: { unique: { caseSensitive: false } } }). ASCII folding preserves spaces. For compound keys use model.meta({ constraints: { compoundUnique: [{ fields: ['shopId', 'slot'], where: { enabled: true } }] } }). Preserve enabled. Use pure refinements, no transforms or coercion.`,
  },
  tenancy: {
    example: 'tenancy',
    page: 'tenants',
    heading: 'Host and route table',
    summary: 'Select Solo or Multi and isolate tenants by hostname.',
    reference: `import { FineServer } from 'seemsfine'
Set FINE_DEPLOYMENT_MODE=SOLO (default) or MULTI before app.open(). In Multi POST /tenants on the deployment host, then app.request(absoluteTenantUrl, init?). Host selects ownership, never authentication.`,
  },
  persistence: {
    example: 'persistence',
    page: 'configuration',
    heading: 'Database',
    summary: 'Configure SQLite storage without writing database plumbing.',
    reference: `import { FineServer } from 'seemsfine'
Set FINE_SQLITE_PATH to a writable file before await app.open(). Registered collections persist automatically. Await app.close() before reopening.`,
  },
  actions: {
    example: 'actions',
    page: 'actions',
    heading: 'Action contract',
    summary: 'Register app.action for custom operations instead of handwritten routes.',
    reference: `import type { Action } from 'seemsfine'
app.action({ name, method, path, input, output, handler: (c, input) => result, mcp? })
Use literal paths, Zod object input (GET query strings, otherwise JSON), and a Zod output schema. Call collection.controller with c and return only safe fields. Output validation cannot undo writes.`,
  },
  errors: {
    example: 'controllers',
    page: 'errors',
    heading: 'Error constructors',
    summary: 'Throw FineError or InputValidationError for HTTP failures.',
    reference: `import { FineError, InputValidationError } from 'seemsfine'
throw new FineError(status, title, detail?) or new InputValidationError() (422) before writing. Read response.errors from the JSON body.`,
  },
  testing: {
    example: 'crud',
    page: 'testing',
    heading: 'Keep tests independent',
    summary: 'Test with app.request and isolated in-memory storage.',
    reference: `import { FineServer } from 'seemsfine'
Use FINE_SQLITE_PATH=:memory: before app.open(). Await app.request(path, init?) → Response. Check saved state after failed writes. Close in finally. Run serially with fresh storage per test.`,
  },
  openapi: {
    example: 'openapi',
    page: 'openapi',
    heading: 'createOpenApi',
    summary: 'Offline OpenAPI generation from app.describe with createOpenApi.',
    reference: `import { createOpenApi } from 'seemsfine/web'
createOpenApi(await app.describe(), { title, version }) → OpenAPI 3.1 document. Register collections and actions first. No app.open() needed.`,
  },
}

export const topicNames = Object.keys(topics) as (keyof typeof topics)[]

// Match readable phrases and public identifiers regardless of case or word separators.
function normalize(text: string) {
  return text.toLowerCase().replace(/[\s_.-]/g, '')
}

// Return a compact index even when no search term is supplied.
export function search(query = '') {
  const terms = query.trim().split(/\s+/).map(normalize)

  // Prefer the topic's own description over incidental mentions in longer references.
  function matches(text: string) {
    const key = normalize(text)

    return terms.every((term) => key.includes(term))
  }

  let results = topicNames.filter(matches)

  if (!results.length) results = topicNames.filter((name) => matches(`${name} ${topics[name].summary}`))
  if (!results.length)
    results = topicNames.filter((name) => matches(topics[name].reference) || matches(get(name, 'docs')))

  return (
    results.map((name) => `${name}: ${topics[name].summary}`).join('\n') || 'No matches. Omit query to browse topics.'
  )
}

// Keep guide text and method signatures aligned with the installed documentation.
function guideSection(item: { page: string; heading: string }) {
  const guide = readFileSync(new URL(`../docs/pages/${item.page}.md`, import.meta.url), 'utf8')
  const article = guide.split(/^## /m).find((part) => part.startsWith(`${item.heading}\n`))

  if (!article) throw new Error(`Missing guide section: ${item.heading}`)

  return `## ${article.trim()}`
}

// Read only a known section from the installed guide, keeping unrelated setup out of the response.
export function get(topic: keyof typeof topics, section = 'reference') {
  const item = topics[topic]

  if (section === 'example') return readFileSync(new URL(`./examples/${item.example}.ts`, import.meta.url), 'utf8')

  if (section === 'docs') {
    const docs = guideSection(item)

    if (topic === 'initialization') return `${docs}\n\n${guideSection({ page: 'packages', heading: 'seemsfine' })}`

    return docs
  }

  if (topic === 'controllers') {
    const methods = [...guideSection(item).matchAll(/^\| `([^(]+\(.*?\))` \|/gm)]

    return `${item.reference}\n${methods.map((match) => match[1]).join(', ')}`
  }

  return item.reference
}
