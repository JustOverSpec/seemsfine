import { expect, test } from 'bun:test'

import { request } from './request.ts'

test('discover both offline tools and go directly to any topic', () => {
  const { tools } = request('tools/list')

  expect(tools.map((tool: { name: string }) => tool.name)).toEqual(['search', 'get'])
  expect(tools[1].inputSchema.properties.topic.enum).toEqual([
    'initialization',
    'collections',
    'crud',
    'controllers',
    'relationships',
    'validation',
    'tenancy',
    'persistence',
    'actions',
    'errors',
    'testing',
    'openapi',
  ])
})

// Read tool output as an agent would, without importing catalogue internals.
function call(name: string, args: Record<string, string> = {}) {
  return request('tools/call', { name, arguments: args }).content[0].text
}

test('browse summaries or narrow by keyword without retrieving setup or code', () => {
  expect(call('search').split('\n')).toHaveLength(12)
  expect(call('search', { query: '  Foreign-Key ' })).toMatch(/^relationships: [^\n]+$/)
  expect(call('search', { query: 'NoSuchCapability' })).toContain('No matches')
})

test('direct lookup gives a public import and usable signature without setup', () => {
  const reference = call('get', { topic: 'controllers' })

  expect(reference).toContain("from 'seemsfine/controllers'")
  expect(reference).toContain('update(c, id, input, parents?)')
  expect(reference).not.toContain('install')
  expect(call('search', { query: 'pagination' })).toContain('crud:')
  expect(request('tools/call', { name: 'get', arguments: { topic: '../package.json' } }).isError).toBe(true)
})

test('guide sections are scoped to their advertised topic', () => {
  const topics = request('tools/list').tools[1].inputSchema.properties.topic.enum

  for (const topic of topics) {
    const docs = call('get', { topic, section: 'docs' })

    expect(docs).toStartWith('## ')
    expect(docs).not.toContain('```')
  }
}, 15000)

test('get returns runnable TypeScript alone when requested', () => {
  const source = call('get', { topic: 'controllers', section: 'example' })

  expect(source).toContain('override async update(')
  expect(source).toContain('await app.close()')
})

test('look up public names in guide sections and constraint options', () => {
  expect(call('search', { query: 'RecordNotFoundError' })).toContain('errors:')
  expect(call('search', { query: 'compoundUnique' })).toContain('validation:')
  expect(call('get', { topic: 'validation' })).toContain('caseSensitive')
  expect(call('get', { topic: 'controllers' })).toContain('descending')
})

test('search prioritizes the requested capability even when words appear in a different order', () => {
  expect(call('search', { query: 'controller override' })).toMatch(/^controllers: [^\n]+$/)
  expect(call('search', { query: 'model validation' })).toMatch(/^validation: [^\n]+$/)
  expect(call('search', { query: 'openapi generation' })).toMatch(/^openapi: [^\n]+$/)
  expect(call('search', { query: 'collection' })).toMatch(/^collections: [^\n]+$/)
})

test('locate root imports without reading the framework entry point', () => {
  expect(call('search', { query: 'root imports' })).toMatch(/^initialization: [^\n]+$/)
  expect(call('search', { query: 'ServerEnv' })).toContain('initialization:')
  const docs = call('get', { topic: 'initialization', section: 'docs' })

  expect(docs).toContain('## seemsfine')
  expect(docs).toContain('`RequestContext`')
  expect(docs).not.toContain('## seemsfine/models')
  expect(docs).not.toContain('revision')
})

test('find the declarations used to narrow writes and select application tools', () => {
  expect(call('search', { query: 'createInput' })).toContain('controllers:')
  expect(call('search', { query: 'updateInput' })).toContain('controllers:')
  expect(call('search', { query: 'mcpOperations' })).toContain('collections:')
})
