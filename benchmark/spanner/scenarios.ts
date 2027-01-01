import { readFileSync } from 'node:fs'

export const scenarios = ['codex', 'seemsfine', 'smidge'] as const

export type Scenario = (typeof scenarios)[number]

const brief = readFileSync(new URL('brief.md', import.meta.url), 'utf8').trim()
const common = 'Use Bun, TypeScript, file-backed SQLite and React 19.'
const backend = 'Use SeemsFine Solo for the backend (/packages/seemsfine.tgz).'
const frontend = 'Use Smidge for the interface (/packages/smidge.tgz).'

/** Keep the task identical and let Codex discover guidance for the assigned stack. */
export function promptFor(scenario: Scenario): string {
  const instructions = [common]

  if (scenario !== 'codex') instructions.push(backend)
  if (scenario === 'smidge') instructions.push(frontend)

  return `${brief}\n\n${instructions.join(' ')}\n`
}
