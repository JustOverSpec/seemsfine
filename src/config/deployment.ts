import { z } from 'zod'

const enabled = z.stringbool({ truthy: ['true'], falsy: ['false'], case: 'sensitive' }).prefault('true')

export const deploymentVariables = {
  FINE_DATASTORE_CONNECTION_ERROR_ACTION: {
    name: 'datastoreConnectionErrorAction',
    schema: z
      .enum(['respond', 'exit'])
      .prefault('respond')
      .describe('Respond with HTTP 503 or exit on datastore connection failure.'),
  },
  FINE_DEPLOYMENT_DOMAIN: {
    name: 'deploymentDomain',
    schema: z
      .string()
      .regex(z.regexes.domain)
      .toLowerCase()
      .prefault('seemsfine.localhost')
      .describe('Base hostname for registered domains in MULTI, without a scheme or port.'),
  },
  FINE_DEPLOYMENT_MODE: {
    name: 'deploymentMode',
    schema: z
      .enum(['SOLO', 'MULTI'])
      .prefault('SOLO')
      .describe('SOLO (default) serves one domain. MULTI serves registered domains.'),
  },
  FINE_MCP_ENABLED: {
    name: 'mcpEnabled',
    schema: enabled.describe('Enable the embedded MCP server.'),
  },
  FINE_OPENAPI_ENABLED: {
    name: 'openApiEnabled',
    schema: enabled.describe('Generate and serve the OpenAPI document at /openapi.json.'),
  },
} as const
