import { expect, test } from 'bun:test'

/** Retry until the deadline so a request sent before Bun starts listening does not fail the test. */
async function requestExample(url: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const response = await fetch(url, { signal, redirect: 'manual' }).catch(() => undefined)

    if (response) return response
    await Bun.sleep(25)
  }

  throw new Error(`Timed out waiting for GET ${url}`)
}

test('bun run start serves Hello World on the configured IP and port', async () => {
  // Keep the same port occupied on another address so a wildcard bind fails.
  await using guard = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(null, { status: 404 }),
  })
  const hostname = '127.0.0.2'
  const server = Bun.spawn([process.execPath, 'run', 'start'], {
    cwd: `${import.meta.dir}/../..`,
    detached: true,
    env: {
      PATH: process.env.PATH,
      FINE_SQLITE_PATH: ':memory:',
      FINE_SERVER_LISTEN_IP: hostname,
      FINE_SERVER_LISTEN_PORT: String(guard.port),
    },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(3000)])

  try {
    const response = await Promise.race([
      requestExample(`http://${hostname}:${guard.port}/`, signal),
      server.exited.then((code) => {
        throw new Error(`bun run start exited before serving the example (exit ${code})`)
      }),
    ])

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('Hello World!')
  } finally {
    abort.abort()
    // Bun runs the package script in a child, so stop the whole process group.
    if (server.exitCode === null) process.kill(-server.pid, 'SIGKILL')
    await server.exited
  }
})
