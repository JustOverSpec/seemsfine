import { expect } from 'bun:test'

/** Isolate startup settings and shared services in a fresh Bun process with only the supplied environment. */
export function runScript(script: string, env: Record<string, string>) {
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', script], { env })
  const stderr = result.stderr.toString()

  expect(result.exitCode, stderr).toBe(0)

  return { stdout: result.stdout.toString(), stderr }
}
