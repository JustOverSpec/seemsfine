import type { output } from 'zod'
import { writeSync } from 'node:fs'

import { ConfigurationError } from '../errors/errors.ts'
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
export type FineConfig = {
  readonly [Entry in Setting as Entry['name']]: output<Entry['schema']>
}

/** Validates the supplied environment, treating blank settings as unset. */
export function parseConfig(env: Readonly<Record<string, string | undefined>>): FineConfig {
  const entries = Object.entries(variables).map(([variable, { name, schema }]) => {
    const parsed = schema.safeParse(env[variable]?.trim() || undefined)

    if (!parsed.success) throw new ConfigurationError(500, `Invalid configuration: ${variable}`)

    return [name, parsed.data] as const
  })

  return Object.fromEntries(entries) as FineConfig
}

export const config = Object.freeze(parseConfig(process.env))

if (!config.serverSilentStartup) {
  const rows = Object.entries(variables).map(([variable, { name }]) => {
    if (variable.length > variableWidth) {
      throw new ConfigurationError(500, `Configuration variable name exceeds ${variableWidth} characters: ${variable}`)
    }

    const source = process.env[variable]?.trim() ? 'environ' : 'default'

    return formatRow(variable, String(config[name]), source)
  })

  const table = [formatRow('Environment Variable', 'Value', 'Source'), ...rows]

  writeSync(process.stderr.fd, `${table.join('\n')}\n`)
}
