import type { output } from 'zod'

import { deploymentVariables } from './configs/deployment.ts'
import { serverVariables } from './configs/server.ts'

const variables = { ...deploymentVariables, ...serverVariables }

type Setting = (typeof variables)[keyof typeof variables]
export type FineConfig = {
  readonly [Entry in Setting as Entry['name']]: output<Entry['schema']>
}

/** Validates the supplied environment, treating blank settings as unset. */
export function parseConfig(env: Readonly<Record<string, string | undefined>>): FineConfig {
  const entries = Object.entries(variables).map(([variable, { name, schema }]) => {
    const parsed = schema.safeParse(env[variable]?.trim() || undefined)

    if (!parsed.success) throw new Error(`Invalid configuration: ${variable}`)

    return [name, parsed.data] as const
  })

  return Object.fromEntries(entries) as FineConfig
}

export const config = Object.freeze(parseConfig(process.env))
