import { expect } from 'bun:test'

import { version } from '../../package.json'

// Exercise the public command, including stdout framing and the SDK's revision negotiation.
export function request(method: string, params = {}, cwd?: string) {
  const messages = [
    {
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    },
    { method: 'notifications/initialized' },
    { id: 2, method, params },
  ]
  const result = Bun.spawnSync(cwd ? [`${cwd}/node_modules/.bin/seemsfine-dev-mcp`] : ['bun', 'run', 'dev:mcp'], {
    cwd,
    stdin: Buffer.from(messages.map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join('')),
    timeout: 5000,
  })

  expect(result.exitCode, result.stderr.toString()).toBe(0)

  const replies = result.stdout
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))

  expect(replies.find((reply) => reply.id === 1).result.serverInfo.version).toStartWith(`${version}+`)

  return replies.find((reply) => reply.id === 2).result
}
