#!/usr/bin/env bun
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'

import { version } from '../package.json'
import { get, search, topicNames } from './catalogue.ts'

const topic = z.enum(topicNames)
const annotations = { readOnlyHint: true, openWorldHint: false }

// Private packages share a version, so distinguish builds by their shipped framework sources.
function frameworkVersion() {
  const root = join(import.meta.dir, '..')
  const hash = new Bun.CryptoHasher('sha256')

  for (const path of [...new Bun.Glob('src/**/*.ts').scanSync(root)].sort()) {
    hash.update(path).update(readFileSync(join(root, path)))
  }

  return `${version}+${hash.digest('hex').slice(0, 12)}`
}

// Keep stdout dedicated to the SDK and avoid opening an application or database.
await serveStdio(() => {
  const server = new McpServer({ name: 'seemsfine-dev', version: frameworkVersion() })

  server.registerTool(
    'search',
    {
      description:
        'Find SeemsFine capabilities. Prefer registered collections, controllers and actions over handwritten HTTP routes and database plumbing.',
      annotations,
      inputSchema: z.object({ query: z.string().optional() }),
    },
    ({ query }) => ({ content: [{ type: 'text', text: search(query) }] }),
  )
  server.registerTool(
    'get',
    {
      description:
        'Look up SeemsFine imports and signatures directly by topic, or request a runnable example or guide section.',
      annotations,
      inputSchema: z.object({ topic, section: z.enum(['reference', 'example', 'docs']).optional() }),
    },
    ({ topic, section }) => ({ content: [{ type: 'text', text: get(topic, section) }] }),
  )

  return server
})
