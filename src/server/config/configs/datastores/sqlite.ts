import { z } from 'zod'

export const sqliteVariables = {
  FINE_SQLITE_PATH: {
    name: 'sqlitePath',
    schema: z
      .string()
      .min(1)
      .prefault('.runtime/seemsfine.sqlite')
      .describe('SQLite file on local disk, relative to the working directory, or :memory: for a temporary database.'),
  },
} as const
