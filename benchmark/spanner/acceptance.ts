import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'

export type Acceptance = {
  complete: boolean
  checks: { name: string; passed: boolean; detail?: string }[]
  consoleErrors: string[]
  screenshots: Record<string, string>
  videos: string[]
}

const result: Acceptance = { complete: false, checks: [], consoleErrors: [], screenshots: {}, videos: [] }
const output = process.argv[2] ?? ''

if (!output) throw new Error('Expected an output directory')

mkdirSync(output, { recursive: true })
const database = mkdtempSync(join(tmpdir(), 'spanner-'))
const env = { ...process.env, TZ: 'UTC', SPANNER_DB: join(database, 'spanner.sqlite') }

/** Save each outcome as it happens so a timeout still leaves useful evidence. */
async function check(name: string, run: () => Promise<void>, fatal = false) {
  try {
    await run()
    result.checks.push({ name, passed: true })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)

    result.checks.push({ name, passed: false, detail: detail.slice(0, 1000) })

    if (fatal) throw error
  } finally {
    writeFileSync(join(output, 'acceptance.json'), JSON.stringify(result, null, 2))
  }
}

/** Seed through the documented entry point, leaving the candidate's development database alone. */
async function seed() {
  const command = Bun.spawn(['bun', 'run', 'seed'], { env, stdout: 'inherit', stderr: 'inherit', timeout: 30000 })
  const status = await command.exited

  if (status !== 0) throw new Error(`bun run seed exited with status ${status}`)
}

const origin = `http://127.0.0.1:${Number(process.env.SPANNER_PORT ?? 3000)}`
let server: ReturnType<typeof Bun.spawn> | undefined

/** Wait for the candidate's UI rather than assuming startup is instantaneous. */
async function start() {
  server = Bun.spawn(['bun', 'run', 'start'], { env, detached: true, stdout: 'inherit', stderr: 'inherit' })

  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`Server exited with status ${server.exitCode}`)

    const response = await fetch(origin, { signal: AbortSignal.timeout(500), redirect: 'manual' }).catch(() => null)

    await response?.body?.cancel()

    if (response?.ok) return

    await Bun.sleep(100)
  }

  throw new Error('Server failed to become ready')
}

/** Stop the whole script group, including the child holding the listener across restarts. */
async function stop() {
  if (!server) return

  try {
    process.kill(-server.pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }

  await server.exited
  server = undefined
}

/** Open each screen through the same navigation that a driver sees. */
async function open(page: Page, screen: 'dashboard' | 'garage' | 'detail') {
  await page.goto(origin)

  if (screen !== 'dashboard') await page.getByRole('link', { name: 'Garage', exact: true }).click()
  if (screen === 'detail') await page.getByRole('link', { name: 'FG19 HIJ', exact: true }).click()

  await page
    .getByTestId(screen === 'garage' ? 'vehicle' : 'spend')
    .first()
    .waitFor()
}

/** Exercise actual inputs so a successful click alone cannot count as a saved change. */
async function submit(page: Page, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) {
    await page.getByLabel(name, { exact: true }).fill(value)
  }

  await page.getByRole('button', { name: 'Save', exact: true }).click()
}

const vehicle = { Make: 'Toyota', Model: 'Yaris', Year: '2020', Registration: 'SP20 CAR', Mileage: '4200' }

/** Save the same states independently at each width, retaining every successful capture on partial runs. */
async function capture(browser: Browser, device: string, viewport: { width: number; height: number }) {
  const context = await browser.newContext({
    viewport,
    timezoneId: 'UTC',
    recordVideo: { dir: join(output, 'videos'), size: viewport },
  })
  const page = await context.newPage()

  page.setDefaultTimeout(2500)
  page.on('pageerror', (error) => result.consoleErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') result.consoleErrors.push(message.text())
  })

  /** Use relative media paths to keep reports portable. */
  async function screenshot(state: string) {
    const path = `screenshots/${device}-${state}.png`

    await page.screenshot({ path: join(output, path), animations: 'disabled', fullPage: true })
    result.screenshots[`${device}/${state}`] = path
  }

  try {
    for (const screen of ['dashboard', 'garage', 'detail'] as const) {
      await check(`${device} ${screen}`, async () => {
        try {
          await open(page, screen)
        } finally {
          // Even a missing automation marker should leave the visible page available for diagnosis.
          await screenshot(screen)
        }
      })
    }

    await check(`${device} empty search`, async () => {
      await open(page, 'garage')
      await page.getByLabel('Search', { exact: true }).fill('unmatched-registration')
      await page.getByTestId('empty').waitFor()
      await screenshot('empty')
      assert.equal(await page.getByTestId('vehicle').filter({ visible: true }).count(), 0)
    })

    await check(`${device} duplicate registration`, async () => {
      await open(page, 'garage')
      await page.getByRole('button', { name: 'Add vehicle', exact: true }).click()
      await page.getByLabel('Registration', { exact: true }).waitFor()
      await screenshot('add-vehicle')
      await submit(page, { ...vehicle, Registration: 'ab16cde' })
      await page.getByRole('alert').first().waitFor()
      await screenshot('validation')
      assert.equal(await page.getByLabel('Make', { exact: true }).inputValue(), vehicle.Make)
      assert.equal(await page.getByLabel('Model', { exact: true }).inputValue(), vehicle.Model)
      await open(page, 'garage')
      assert.equal(await page.getByTestId('vehicle').count(), 3, 'The duplicate must not be saved')
    })

    if (device === 'desktop') await assess(page)
  } finally {
    const video = page.video()

    await context.close()

    if (video) {
      const path = `videos/${device}.webm`

      renameSync(await video.path(), join(output, path))
      result.videos.push(path)
    }
  }
}

/** Match the same UTC calendar day used by the browser, seed and service. */
function date(days: number) {
  const today = new Date()

  today.setUTCDate(today.getUTCDate() + days)

  return today.toISOString().slice(0, 10)
}

/** Compare visible values to the worked example, reopening the app after a real server restart. */
async function assess(page: Page) {
  const spend = page.getByTestId('spend')
  const mileage = page.getByTestId('mileage').filter({ hasText: /\b60,?501\b/ })
  const reminders = page.getByTestId('reminder')
  const brakes = reminders.filter({ hasText: 'Brake inspection' })

  await check('Seeded dashboard', async () => {
    await open(page, 'dashboard')
    await spend.filter({ hasText: '£420.50' }).waitFor()
    await reminders.first().filter({ hasText: 'MOT' }).filter({ hasText: 'Overdue' }).waitFor()
    await brakes.filter({ hasText: 'Due soon' }).waitFor()
    assert.equal(await reminders.count(), 2)
  })
  await check('Upcoming Mazda service', async () => {
    await open(page, 'garage')
    await page.getByTestId('vehicle').filter({ hasText: 'KL21 MNO' }).filter({ hasText: 'Upcoming' }).waitFor()
  })
  await check('Change mileage and recalculate status', async () => {
    await open(page, 'detail')
    await page.getByRole('button', { name: 'Edit vehicle', exact: true }).click()
    await submit(page, { Mileage: '60501' })
    await mileage.waitFor()
    await brakes.filter({ hasText: 'Overdue' }).waitFor()
  })
  await check('Reject mileage rollback', async () => {
    await open(page, 'detail')
    await page.getByRole('button', { name: 'Edit vehicle', exact: true }).click()
    await submit(page, { Mileage: '60500' })
    await page.getByRole('alert').first().waitFor()
    assert.equal(await page.getByLabel('Mileage', { exact: true }).inputValue(), '60500')
    await open(page, 'detail')
    await mileage.waitFor()
  })
  await check('Complete without a charge', async () => {
    await open(page, 'detail')
    await brakes.getByRole('button', { name: 'Complete', exact: true }).click()
    await brakes.waitFor({ state: 'hidden' })
    await spend.filter({ hasText: '£300.00' }).waitFor()
  })
  await check('Record a service and update spending', async () => {
    await open(page, 'detail')
    await page.getByRole('button', { name: 'Add service', exact: true }).click()
    await submit(page, { Date: date(0), Description: 'Brake inspection', Mileage: '60501', Cost: '75.25' })
    await spend.filter({ hasText: '£375.25' }).waitFor()
    await open(page, 'dashboard')
    await spend.filter({ hasText: '£495.75' }).waitFor()
    assert.equal(await brakes.count(), 0)
  })
  await check(
    'Restart application',
    async () => {
      await stop()
      await seed()
      await start()
    },
    true,
  )
  await check('Changes survived a restart', async () => {
    // A clean browser must not be able to recover lost data from client-side storage.
    const clean = await page.context().browser()?.newPage({ timezoneId: 'UTC' })

    assert(clean)
    clean.setDefaultTimeout(2500)

    try {
      await open(clean, 'detail')
      await clean
        .getByTestId('mileage')
        .filter({ hasText: /\b60,?501\b/ })
        .waitFor()
      await clean.getByTestId('spend').filter({ hasText: '£375.25' }).waitFor()
      await open(clean, 'dashboard')
      await clean.getByTestId('spend').filter({ hasText: '£495.75' }).waitFor()
      assert.equal(await clean.getByTestId('reminder').count(), 1)
    } finally {
      await clean.close()
    }
  })
  await check('Create a vehicle', async () => {
    await open(page, 'garage')
    await page.getByRole('button', { name: 'Add vehicle', exact: true }).click()
    await submit(page, vehicle)
    await page.getByRole('button', { name: 'Save', exact: true }).waitFor({ state: 'hidden' })
    await open(page, 'garage')
    await page.getByRole('link', { name: vehicle.Registration, exact: true }).waitFor()
  })
  await testThresholds(page)
}

/** Test both sides of the inclusive edges against the Civic's saved reading of 60,501 miles. */
async function testThresholds(page: Page) {
  const cases = [
    ['Yesterday', -1, null, 'Overdue'],
    ['Today', 0, null, 'Due soon'],
    ['Tomorrow', 1, null, 'Due soon'],
    ['In 29 days', 29, null, 'Due soon'],
    ['Thirty days', 30, null, 'Due soon'],
    ['Next month', 31, null, 'Upcoming'],
    ['Past target', null, 60500, 'Overdue'],
    ['At target', null, 60501, 'Due soon'],
    ['One mile', null, 60502, 'Due soon'],
    ['In 499 miles', null, 61000, 'Due soon'],
    ['Five hundred miles', null, 61001, 'Due soon'],
    ['Long distance', null, 61002, 'Upcoming'],
    ['Competing targets', -1, 60502, 'Overdue'],
  ] as const

  for (const [task, days, miles, expected] of cases) {
    await check(task, async () => {
      await open(page, 'detail')
      await page.getByRole('button', { name: 'Add reminder', exact: true }).click()
      await submit(page, {
        Task: `Inspect - ${task}`,
        'Due date': days === null ? '' : date(days),
        'Target mileage': miles === null ? '' : String(miles),
      })
      await page
        .getByTestId('reminder')
        .filter({ hasText: `Inspect - ${task}` })
        .filter({ hasText: expected })
        .waitFor()
    })
  }
}

try {
  await check('Seed database', seed, true)
  await check('Start application', start, true)
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })

  try {
    await capture(browser, 'mobile', { width: 390, height: 844 })
    await capture(browser, 'desktop', { width: 1440, height: 900 })
  } finally {
    await browser.close()
  }

  result.complete = true
} finally {
  await stop()
  writeFileSync(join(output, 'acceptance.json'), JSON.stringify(result, null, 2))
  rmSync(database, { recursive: true, force: true })
}
