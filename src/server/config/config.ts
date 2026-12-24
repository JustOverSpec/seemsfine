import type { output } from 'zod'
import { writeSync } from 'node:fs'

import { ConfigurationError } from '#errors'
import { datastoreVariables } from './configs/datastores/datastore.ts'
import { sqliteVariables } from './configs/datastores/sqlite.ts'
import { deploymentVariables } from './configs/deployment.ts'
import { serverVariables } from './configs/server.ts'

const variables = { ...datastoreVariables, ...deploymentVariables, ...serverVariables, ...sqliteVariables }

const variableWidth = 39
const valueWidth = 32

/**
 * Formats one row of the startup configuration report, wrapping the value by terminal display width.
 */
function formatRow(variable: string, value: string, source: string): string {
  // Preserve explicit line breaks and render other terminal controls as visible text.
  const printable = value.replace(/\p{Cc}/gu, (char) =>
    char === '\n' ? char : `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`,
  )
  const [first = '', ...rest] = Bun.wrapAnsi(printable, valueWidth, { hard: true, trim: false, wordWrap: false }).split(
    '\n',
  )
  const padding = ' '.repeat(valueWidth - Bun.stringWidth(first))

  return [
    `${variable.padEnd(variableWidth)} ${first}${padding} ${source}`,
    ...rest.map((line) => `${' '.repeat(variableWidth + 1)}${line}`),
  ].join('\n')
}

type Setting = (typeof variables)[keyof typeof variables]
type ConfigValues = {
  readonly [Entry in Setting as Entry['name']]: output<Entry['schema']>
}

export interface FineConfig extends ConfigValues {}

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: The constructor assigns every schema-derived setting.
export class FineConfig {
  /** Validates the supplied environment, treating blank settings as unset. */
  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    for (const [variable, { name, schema }] of Object.entries(variables)) {
      const parsed = schema.safeParse(env[variable]?.trim() || undefined)

      if (!parsed.success) throw new ConfigurationError(500, `Invalid configuration: ${variable}`)

      Object.assign(this, { [name]: parsed.data })
    }
  }
}

/** Validate every setting together and print the optional report only after validation succeeds. */
function loadConfig(): FineConfig {
  const settings = Object.freeze(new FineConfig())

  if (!settings.serverSilentStartup) {
    const rows = Object.entries(variables).map(([variable, { name }]) => {
      if (variable.length > variableWidth) {
        throw new ConfigurationError(
          500,
          `Configuration variable name exceeds ${variableWidth} characters: ${variable}`,
        )
      }

      const source = process.env[variable]?.trim() ? 'environ' : 'default'

      return formatRow(variable, String(settings[name]), source)
    })

    const table = [formatRow('Environment Variable', 'Value', 'Source'), ...rows]

    writeSync(process.stderr.fd, `${table.join('\n')}\n🛠️  configuration applied\n`)
  }

  return settings
}

let snapshot: FineConfig | undefined
const shared = {} as FineConfig

for (const { name } of Object.values(variables)) {
  Object.defineProperty(shared, name, {
    enumerable: true,
    /** Resolve settings only when a caller first reads a value. */
    get() {
      snapshot ??= loadConfig()

      return snapshot[name]
    },
  })
}

export const config = Object.freeze(shared)
