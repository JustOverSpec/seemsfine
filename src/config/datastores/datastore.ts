import { z } from 'zod'

export const datastoreVariables = {
  FINE_DATASTORE_BACKEND: {
    name: 'datastoreBackend',
    schema: z.enum(['sqlite']).prefault('sqlite').describe('Datastore backend. Only SQLite is supported.'),
  },
} as const
