import assert from 'node:assert/strict'

import { chromium } from 'playwright'

import { checkGuide } from './guide.ts'

const spec = {
  openapi: '3.1.0',
  info: { title: 'Orders', version: '1' },
  paths: {
    'x-group': 'Storefront',
    '/orders': {
      servers: [{ url: '/' }],
      get: {
        summary: 'List orders',
        responses: { 200: { description: 'A page of orders' } },
      },
    },
  },
  components: { schemas: { Order: { type: 'object', properties: { quantity: { type: 'integer' } } } } },
}

/** Echo the actual request host to expose routing mistakes in Multi mode. */
function identifyHost(request: Request) {
  return Response.json({ source: new URL(request.url).hostname }, { headers: { 'Access-Control-Allow-Origin': '*' } })
}

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  routes: {
    '/reference/openapi.json': () => Response.json(spec),
    '/tenants': identifyHost,
    '/tenant': identifyHost,
    '/test/orders': () => Response.json({ message: 'From test store' }),
    '/reference/': () => new Response(Bun.file('dist/index.html')),
    '/reference/api.html': () => new Response(Bun.file('dist/api.html')),
    '/reference/diagrams/:asset': (request) => new Response(Bun.file(`dist/diagrams/${request.params.asset}`)),
    '/reference/orders.openapi.json': () => new Response(Bun.file('dist/orders.openapi.json')),
    '/reference/assets/:asset': (request) => new Response(Bun.file(`dist/assets/${request.params.asset}`)),
  },
})

try {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN })
  const page = await browser.newPage()

  try {
    const errors: Error[] = []
    const target = new URL('/test', server.url).href

    /** Apply the same base to both documents to distinguish relative and absolute targets. */
    async function setBaseUrl() {
      await page.getByRole('button', { name: 'Base URL' }).click()
      await page.getByRole('textbox', { name: 'Base URL' }).fill(target)
      await page.getByRole('button', { name: 'Apply' }).click()
    }

    /** Send through the actual tester and check the response the user sees. */
    async function send(path: string, expected: string) {
      await page.getByRole('button', { name: `Test Request (get ${path})`, exact: true }).click()
      await page.getByRole('dialog', { name: 'API Client' }).waitFor()
      assert.equal(await page.getByText('Open file', { exact: true }).isVisible(), false)
      await page.getByRole('button', { name: /Send get request/ }).click()
      await page
        .getByRole('region', { name: 'Response', exact: true })
        .getByText(expected, { exact: false })
        .first()
        .waitFor()
      await page.getByRole('button', { name: 'Close Client' }).click()
    }

    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error))
    await checkGuide(page, server.url)
    await page.goto(new URL('/reference/api.html', server.url).href)
    await page.getByRole('heading', { name: 'Orders', exact: true }).first().waitFor()
    assert.ok(await page.getByText('List orders', { exact: true }).count())
    console.log('PASS — Load the neighboring OpenAPI document from a subdirectory')
    await page.getByRole('button', { name: /Open Search/ }).click()
    await page.getByRole('combobox', { name: 'Enter search query' }).fill('order')
    await page.getByRole('option', { name: /Models: Order/ }).click()
    await page.getByText('quantity', { exact: true }).first().waitFor()
    await page.getByRole('link', { name: /List orders/ }).click()
    console.log('PASS — Find schemas and navigate to an operation')
    await page.getByRole('button', { name: 'Set dark mode' }).click()
    await page.getByRole('button', { name: 'Set light mode' }).waitFor()
    const banner = page.getByRole('banner')

    assert.equal(await banner.evaluate((element) => getComputedStyle(element).colorScheme), 'dark')
    assert.equal(await banner.evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(13, 17, 25)')
    await page.getByRole('button', { name: 'Set light mode' }).click()
    await page.getByRole('button', { name: 'Set dark mode' }).waitFor()
    assert.equal(await banner.evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)')
    console.log('PASS — Keep the Studio header in step with the reference theme')
    await setBaseUrl()
    await send('/orders', 'From test store')
    console.log('PASS — Send a real request to a relative server at the selected base URL')
    await page.route('**/openapi.json', (route) => route.fulfill({ status: 404 }))
    await page.reload()
    await page.getByRole('alert').filter({ hasText: '404' }).waitFor()
    await page.unroute('**/openapi.json')
    await page.getByRole('button', { name: 'Retry' }).click()
    await page.getByRole('heading', { name: 'Orders', exact: true }).waitFor()
    console.log('PASS — Recover from a missing specification')
    const picker = page.getByLabel('Open OpenAPI file')
    const multi = {
      openapi: '3.1.1',
      info: { title: 'Shipments', version: '1' },
      paths: {
        '/tenants': {
          servers: [{ url: `http://deployment.localhost:${server.port}` }],
          get: { summary: 'List tenants', responses: { 200: { description: 'All tenants' } } },
        },
        '/tenant': {
          servers: [{ url: `http://{tenant}.localhost:${server.port}`, variables: { tenant: { default: 'acme' } } }],
          get: { summary: 'Read tenant', responses: { 200: { description: 'Current tenant' } } },
        },
      },
    }
    const local = { name: 'custom.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(multi)) }
    const choosing = page.waitForEvent('filechooser')

    await page.getByRole('button', { name: 'Open file' }).click()
    await (await choosing).setFiles(local)
    await page.getByRole('heading', { name: 'Shipments', exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Orders', exact: true }).count(), 0)
    console.log('PASS — Replace the API with a local file')
    await setBaseUrl()
    await send('/tenants', 'deployment.localhost')
    await send('/tenant', 'acme.localhost')
    console.log('PASS — Keep the deployment and tenant servers independent of the relative URL setting')
    const invalidFiles = ['{', JSON.stringify({ ...spec, openapi: '3.0.3' }), JSON.stringify({ openapi: '3.1.0' })]

    for (const [index, invalid] of invalidFiles.entries()) {
      const name = `invalid-${index}.json`

      await picker.setInputFiles({ ...local, name, buffer: Buffer.from(invalid) })
      await page.getByRole('alert').filter({ hasText: name }).filter({ hasText: 'OpenAPI 3.1' }).waitFor()
      assert.equal(await page.getByRole('heading', { name: 'Shipments', exact: true }).count(), 0)
    }
    await picker.setInputFiles(local)
    await page.getByRole('heading', { name: 'Shipments', exact: true }).waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS — Reject malformed or unsupported documents and recover')
  } finally {
    await browser.close()
  }
} finally {
  await server.stop(true)
}
