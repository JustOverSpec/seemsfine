import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { dependencies, devDependencies } from '../../package.json'
import tsconfig from '../../tsconfig.json'
import { request } from './request.ts'

test('a standalone consumer can typecheck and run every distinct catalogue example', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'seemsfine-consumer-'))

  // Fail with the consumer's diagnostics so missing package files and broken examples are visible.
  function run(args: string[], dir = cwd) {
    const result = Bun.spawnSync(['bun', ...args], { cwd: dir, timeout: 30000 })

    expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(0)
  }

  try {
    run(['pm', 'pack', '--filename', join(cwd, 'seemsfine.tgz'), '--quiet'], process.cwd())
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({
        type: 'module',
        dependencies: {
          seemsfine: 'file:./seemsfine.tgz',
          zod: dependencies.zod,
          '@logtape/logtape': devDependencies['@logtape/logtape'],
          '@types/bun': devDependencies['@types/bun'],
          typescript: devDependencies.typescript,
        },
      }),
    )
    writeFileSync(join(cwd, 'tsconfig.json'), JSON.stringify({ compilerOptions: tsconfig.compilerOptions }))
    run(['install', '--ignore-scripts'])

    const { tools } = request('tools/list', {}, cwd)
    const topics: string[] = tools.find((tool: { name: string }) => tool.name === 'get').inputSchema.properties.topic
      .enum
    const examples = new Map<string, string>()

    for (const topic of topics) {
      const reference = request('tools/call', { name: 'get', arguments: { topic } }, cwd)
      const imports = reference.content[0].text.match(/^import .*$/gm)

      expect(imports).toBeTruthy()
      writeFileSync(join(cwd, `${topic}.imports.ts`), imports.join('\n'))

      const docs = request('tools/call', { name: 'get', arguments: { topic, section: 'docs' } }, cwd)

      expect(docs.isError, topic).toBeFalsy()

      const result = request('tools/call', { name: 'get', arguments: { topic, section: 'example' } }, cwd)
      const code = result.content[0].text

      expect(result.isError).toBeFalsy()
      expect(code).toContain("from 'seemsfine'")
      examples.set(code, topic)
    }

    for (const [code, topic] of examples) writeFileSync(join(cwd, `${topic}.ts`), code)

    run(['run', 'tsc', '--noEmit'])

    for (const topic of examples.values()) run([`${topic}.ts`])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}, 60000)
