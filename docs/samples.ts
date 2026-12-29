const origin = 'http://127.0.0.1:3000'
const input = { name: 'First order', reference: 'A123', total: 5 }
const order = {
  enabled: true,
  id: '7f30e3bb-f7fd-4025-81e0-0de716c397c9',
  createdAt: '2026-12-29T11:49:15.780Z',
  updatedAt: '2026-12-29T11:49:15.780Z',
  ...input,
  quantity: 1,
}
const item = `/orders/${order.id}`
const page = '/orders?page%5Bnumber%5D=1&page%5Bsize%5D=20'
const patch = { quantity: 3 }

// Build both language examples from one request so the method, path and JSON cannot drift.
function request(method: string, path: string, body?: object) {
  const url = origin + path
  const json = JSON.stringify(body)
  const curl = `curl -i ${method === 'PATCH' ? '-X PATCH ' : ''}${url}`
  const options = body
    ? `, {
  method: '${method}',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(${json}),
}`
    : ''

  return {
    curl: {
      language: 'shellscript',
      code: body
        ? `${curl} \\
  -H 'Content-Type: application/json' \\
  -d '${json}'`
        : curl,
    },
    js: {
      language: 'javascript',
      code: `const response = await fetch('${url}'${options})
console.log(response.status, await response.json())`,
    },
  }
}

// Show valid, copyable JSON without maintaining separate escaped form and display strings.
function response(value: object) {
  return { language: 'json', code: JSON.stringify(value, null, 2) }
}

const create = request('POST', '/orders', input)
const list = request('GET', '/orders')
const read = request('GET', item)
const update = request('PATCH', item, patch)

export const samples = {
  sfCreate: create.curl,
  sfCreateJs: create.js,
  sfList: list.curl,
  sfListJs: list.js,
  sfRead: read.curl,
  sfReadJs: read.js,
  sfUpdate: update.curl,
  sfUpdateJs: update.js,
  sfCreated: response({ data: order }),
  sfUpdated: response({ data: { ...order, ...patch, updatedAt: '2026-12-29T11:50:08.012Z' } }),
  sfListed: response({
    data: [order],
    links: { self: page, first: page, last: page, prev: null, next: null },
    meta: {
      pagination: {
        page: { number: 1, size: 20 },
        totalItems: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      },
    },
  }),
  sfMalformed: response({ errors: [{ status: 400, title: 'bad request', detail: 'Malformed JSON request body' }] }),
  sfMissing: response({ errors: [{ status: 404, title: 'record not found' }] }),
  sfDuplicate: response({ errors: [{ status: 409, title: 'uniqueness violation', detail: 'reference' }] }),
  sfInvalid: response({ errors: [{ status: 422, title: 'validation error', detail: { path: ['total'] } }] }),
  sfPage: response({ errors: [{ status: 422, title: 'invalid page', detail: 'page[size]' }] }),
  sfFieldset: response({ errors: [{ status: 422, title: 'invalid fieldset', detail: 'fields' }] }),
}
