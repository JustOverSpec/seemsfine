import { expect, test } from 'bun:test'

/** Use the real CLI boundary so invalid invocations cannot start a billable run. */
function invoke(...args: string[]) {
  return Bun.spawnSync([process.execPath, 'run', 'benchmark', ...args], { env: { PATH: '' } })
}

test('the CLI describes a no-generation smoke check and rejects invalid limits before running Docker', () => {
  const help = invoke('--help')

  expect(help.stdout.toString()).toContain('--smoke')
  expect(help.exitCode).toBe(0)

  for (const argument of ['--repeat', '--timeout']) {
    for (const value of ['0', '-1', '1.5', 'Infinity', '1e5', 'no']) {
      const result = invoke(argument, value)

      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.toString()).toContain(argument)
    }
  }
})

test('smoke preflight rejects extra skills before requesting credentials or sending a prompt', async () => {
  const { runCodex } = await import('../../benchmark/codex.ts')
  const trace: string[] = []

  await expect(
    runCodex(mockServer('stray'), {
      skills: [],
      smidge: false,
      model: 'demo',
      effort: 'medium',
      timeout: 5000,
      record: (line) => trace.push(line),
    }),
  ).rejects.toThrow('Unexpected skills')
  expect(trace).toEqual([])
})

/** Exercise the real stdio protocol with a deterministic non-billing subprocess. */
function mockServer(skill?: string, failure?: string) {
  return [
    process.execPath,
    '-e',
    `
    for await (const line of console) {
      const {method, id} = JSON.parse(line)
      if (!id) continue
      if (method === 'turn/start') {
        for (const message of [
          {method:'turn/started'},
          {method:'thread/tokenUsage/updated', params:{ tokenUsage: {total:{inputTokens:57,outputTokens:9,cachedInputTokens:7,reasoningOutputTokens:4}}}},
          {method:'item/completed',params:{item:{type:'commandExecution',command:'cat /x/SKILL.md; echo secret-only-token',aggregatedOutput:'secret-only',exitCode:0,status:'completed'}}},
          {method:'item/completed',params:{item:{type:'agentMessage',text:'READY'}}},
          {method:'turn/completed',params:{turn:${JSON.stringify(failure ? { status: 'failed', error: { codexErrorInfo: failure } } : { status: 'completed' })}}}
        ]) console.log(JSON.stringify(message))
        continue
      }
      const result = {
        'initialize': {userAgent: 'test',codexHome:'/home/node/.codex'},
        'account/login/start': {type:'chatgptAuthTokens'},
        'skills/list': {data: [{cwd:'/app',errors: [], skills: ${JSON.stringify(skill ? [{ name: skill, enabled: true }] : [])}}]},
        'mcpServerStatus/list': {data: [], nextCursor: null},
        'thread/start': {thread: {id:'demo'}, model:'demo', instructionSources: [], cwd:'/app'},
      }[method]
      console.log(JSON.stringify({id, result}))
    }
  `,
  ]
}

test('one turn reports cumulative usage without logging authentication or command output', async () => {
  const { runCodex } = await import('../../benchmark/codex.ts')
  const trace: string[] = []
  const output = await runCodex(mockServer(), {
    model: 'demo',
    effort: 'medium',
    timeout: 5000,
    skills: [],
    smidge: false,
    record: (line) => trace.push(line),
    prompt: 'say ready',
    login: () => ({ accessToken: 'secret-only-token', chatgptAccountId: 'secret-only-id' }),
  })

  expect(output).toBe('READY')
  expect(trace.join('\n')).not.toContain('secret-only')
  expect(trace.map((line) => JSON.parse(line))).toContainEqual(
    expect.objectContaining({
      type: 'turn.completed',
      usage: { input_tokens: 57, output_tokens: 9, cached_input_tokens: 7, reasoning_output_tokens: 4 },
    }),
  )
  expect(trace.join('\n')).toContain('cat /x/SKILL.md')
})

test('preflight rejects a missing required catalogue', async () => {
  const { runCodex } = await import('../../benchmark/codex.ts')

  await expect(
    runCodex(mockServer(), {
      model: 'demo',
      effort: 'medium',
      timeout: 5000,
      smidge: true,
      skills: [],
      record: () => {},
    }),
  ).rejects.toThrow('MCP')
})

test('timeouts kill an unresponsive transport without accepting a partial run', async () => {
  const { runCodex } = await import('../../benchmark/codex.ts')

  await expect(
    runCodex([process.execPath, '-e', 'await Bun.sleep(500)'], {
      skills: [],
      smidge: false,
      model: 'demo',
      effort: 'low',
      timeout: 50,
      record: () => {},
    }),
  ).rejects.toThrow('timed out')
})

test('the benchmark refuses to send a turn without credentials', async () => {
  const { runCodex } = await import('../../benchmark/codex.ts')

  await expect(
    runCodex(mockServer(), {
      skills: [],
      smidge: false,
      model: 'demo',
      effort: 'low',
      timeout: 2000,
      prompt: 'demo',
      record: () => {},
    }),
  ).rejects.toThrow('Missing ChatGPT login')
})

test('classify exhausted generation limits separately from account and service failures', async () => {
  const { runCodex } = await import('../../benchmark/codex.ts')

  for (const reason of ['contextWindowExceeded', 'sessionBudgetExceeded', 'usageLimitExceeded']) {
    const result = runCodex(mockServer(undefined, reason), {
      model: 'demo',
      effort: 'medium',
      timeout: 5000,
      skills: [],
      smidge: false,
      record: () => {},
      prompt: 'demo',
      login: () => ({ accessToken: 'secret-only-token', chatgptAccountId: 'secret-only-id' }),
    })

    await expect(result).rejects.toThrow(reason === 'usageLimitExceeded' ? 'quota' : 'Generation limit')
  }
})
