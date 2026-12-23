import { z } from 'zod'

export const deploymentVariables = {
  FINE_DEPLOYMENT_MODE: {
    name: 'deploymentMode',
    schema: z.enum(['SOLO']).prefault('SOLO').describe('SOLO (default) serves one tenant.'),
  },
} as const
