import type { output } from 'zod'

import { deploymentVariables } from './configs/deployment.ts'
import { serverVariables } from './configs/server.ts'

const variables = { ...deploymentVariables, ...serverVariables }

type Setting = (typeof variables)[keyof typeof variables]
type ConfigValues = {
  readonly [Entry in Setting as Entry['name']]: output<Entry['schema']>
}

export interface FineConfig extends ConfigValues {}

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: The constructor assigns every schema-derived setting.
export class FineConfig {
  /** Validates the environment at startup, treating blank settings as unset. */
  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    for (const [variable, { name, schema }] of Object.entries(variables)) {
      const parsed = schema.safeParse(env[variable]?.trim() || undefined)

      if (!parsed.success) throw new Error(`Invalid configuration: ${variable}`)

      Object.assign(this, { [name]: parsed.data })
    }
  }
}

export const config = Object.freeze(new FineConfig())
