import app from '#app'

if (process.argv.length > 2) {
  console.error('Usage: bun run describe')
  process.exit(1)
}

try {
  console.log(JSON.stringify(await app.describe(), null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
