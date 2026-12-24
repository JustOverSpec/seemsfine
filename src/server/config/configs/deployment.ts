import { z } from 'zod'

export const deploymentVariables = {
  FINE_DATASTORE_CONNECTION_ERROR_ACTION: {
    name: 'datastoreConnectionErrorAction',
    schema: z
      .enum(['respond', 'exit'])
      .prefault('respond')
      .describe('Respond with HTTP 503 or exit on datastore connection failure.'),
  },
  FINE_DEPLOYMENT_MODE: {
    name: 'deploymentMode',
    schema: z.enum(['SOLO']).prefault('SOLO').describe('SOLO (default) serves one tenant.'),
  },
} as const
