import type { RequestContext } from '#middleware'
import type { FineServer } from '../server.ts'
import { dispatch } from './request.ts'
import { prepareTools } from './tools.ts'

/** Share discovery metadata across the fresh protocol instances created for each HTTP exchange. */
export async function prepareMcp(app: FineServer, ...args: Parameters<typeof prepareTools>) {
  // Keep offline descriptions and deployments without MCP independent of the transport runtime.
  const { createMcpHandler, ProtocolError, ProtocolErrorCode, Server } = await import('@modelcontextprotocol/server')
  const { tools, endpoints } = prepareTools(...args)

  // The legacy transport reconstructs the request, so capture the resolved context before SDK dispatch.
  return async (c: RequestContext) => {
    const handler = createMcpHandler(() => {
      const server = new Server({ name: 'SeemsFine', version: '1' }, { capabilities: { tools: {} } })

      server.setRequestHandler('tools/list', () => ({ tools }))

      server.setRequestHandler('tools/call', async ({ params }) => {
        const endpoint = endpoints.get(params.name)

        if (!endpoint) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Unknown tool')
        const result = await dispatch(app, c, endpoint, params.arguments ?? {})

        return server.projectCallToolResult(result, undefined)
      })

      return server
    })

    try {
      return await handler.fetch(c.req.raw)
    } finally {
      await handler.close()
    }
  }
}
