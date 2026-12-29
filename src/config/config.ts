import type { output } from 'zod'
import { writeSync } from 'node:fs'

import { ConfigurationError } from '#errors'
import { datastoreVariables } from './datastores/datastore.ts'
import { sqliteVariables } from './datastores/sqlite.ts'
import { deploymentVariables } from './deployment.ts'
import { serverVariables } from './server.ts'

const variables = { ...datastoreVariables, ...deploymentVariables, ...serverVariables, ...sqliteVariables }

const variableWidth = 39
const valueWidth = 32

/**
 * Wrap long values under the value column and print the source only on the first line. Measure terminal
 * columns because a wide character can occupy two cells and a combining mark can occupy none.
 * Escaping control characters before wrapping keeps the printed width predictable.
 */
function formatRow(variable: string, value: string, source: string): string {
  // Escape terminal controls so settings cannot change the display, but keep intentional line breaks.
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
  /** Treat blank settings as missing so each schema can apply its default during validation. */
  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    for (const [variable, { name, schema }] of Object.entries(variables)) {
      const parsed = schema.safeParse(env[variable]?.trim() || undefined)

      if (!parsed.success) throw new ConfigurationError(500, `Invalid configuration: ${variable}`)

      Object.assign(this, { [name]: parsed.data })
    }
  }
}

/**
 * Validate the entire environment before printing any settings. A failed startup can retry, and a
 * partial report from the failed attempt would make it unclear which configuration took effect.
 *
 * Show the parsed values that services will use. Check the original environment for the source column
 * because an explicit setting can equal its default, and a blank setting counts as missing.
 */
export function loadConfig(): FineConfig {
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
