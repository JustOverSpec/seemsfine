import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

const [destination, option, ...extra] = Bun.argv.slice(2)

if (
  !destination?.trim() ||
  destination.startsWith('-') ||
  (option !== undefined && option !== '--multi') ||
  extra.length
) {
  console.error('Usage: bun run new <destination> [--multi]')
  process.exit(1)
}

// Resolve the nearest existing parent so symlinks cannot route a new app into the framework checkout.
function findExistingParent(path: string, checkout: string) {
  if (lstatSync(path, { throwIfNoEntry: false })) {
    throw new Error(`Destination already exists: ${path}`)
  }

  let parent = dirname(path)

  while (!lstatSync(parent, { throwIfNoEntry: false })) {
    parent = dirname(parent)
  }

  const existing = realpathSync(parent)

  if (existing === checkout || existing.startsWith(checkout + sep)) {
    throw new Error('Choose a destination outside the SeemsFine checkout. Try bun run new ../salon')
  }

  return parent
}

// Read only starter files, so local settings stay private and missing inputs fail before any writes.
function readStarter(salon: string, name: string, mode: string) {
  const files = new Map<string, string>()

  for (const file of [
    'src/app.ts',
    'src/actions/availability.ts',
    'src/collections/bookings.ts',
    'src/collections/services.ts',
    'src/collections/stylists.ts',
    'src/controllers/booking.ts',
    'src/models/booking.ts',
    'tests/setup.ts',
    'tests/collections/bookings.test.ts',
    'tests/collections/stylists.test.ts',
    '.env.test',
    '.gitignore',
    'tsconfig.json',
    'AGENTS.md',
  ]) {
    files.set(file, readFileSync(join(salon, file), 'utf8'))
  }

  const manifest = JSON.parse(readFileSync(join(salon, 'package.template.json'), 'utf8'))
  const env = readFileSync(join(salon, mode, '.env.example'), 'utf8')
  const scripts = ['describe.ts', 'openapi.ts']

  if (mode === 'multi') {
    scripts.push('tenant.ts')
    manifest.scripts['tenant:create'] = 'bun scripts/tenant.ts create'
    manifest.scripts['tenant:list'] = 'bun scripts/tenant.ts list'
  }

  for (const script of scripts) {
    files.set(`scripts/${script}`, readFileSync(join(import.meta.dir, script), 'utf8'))
  }

  files.set('package.json', `${JSON.stringify({ ...manifest, name }, null, 2)}\n`)
  files.set('biome.json', readFileSync(join(salon, 'biome.template.json'), 'utf8'))
  files.set('README.md', readFileSync(join(salon, mode, 'README.md'), 'utf8'))
  files.set('.env.example', env)
  files.set('.env', env)

  return files
}

// Claim the destination exclusively and roll back only files and directories created by this run.
function writeStarter(path: string, parent: string, files: Map<string, string>) {
  const created: string[] = []
  const directories = new Set<string>()

  // Create missing directories in order so a failure can unwind them without touching existing parents.
  function createDirectory(directory: string) {
    if (directory === parent || directories.has(directory)) return

    createDirectory(dirname(directory))
    mkdirSync(directory)
    directories.add(directory)
  }

  try {
    for (const [file, content] of files) {
      const output = join(path, file)

      createDirectory(dirname(output))
      const descriptor = openSync(output, 'wx')

      try {
        created.push(output)
        writeFileSync(descriptor, content)
      } finally {
        closeSync(descriptor)
      }
    }
  } catch (error) {
    for (const file of created) unlinkSync(file)

    for (const directory of [...directories].reverse()) rmdirSync(directory)

    throw error
  }
}

try {
  const path = resolve(destination)
  const mode = option ? 'multi' : 'solo'
  const checkout = realpathSync(resolve(import.meta.dir, '../..'))
  const parent = findExistingParent(path, checkout)
  const files = readStarter(join(checkout, 'examples/salon'), basename(path), mode)

  writeStarter(path, parent, files)

  const steps = [`cd ${Bun.$.escape(path)}`, 'bun install', 'bun test']

  if (mode === 'multi') steps.push('bun run tenant:create "Blue" blue.seemsfine.localhost')
  steps.push('bun run dev')

  console.log(JSON.stringify({ path, mode, steps }, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
