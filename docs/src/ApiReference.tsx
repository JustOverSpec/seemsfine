import type { DocsCodeProps, DocsParametersProps } from '@sparks/studiov2'
import { DocsCode, DocsEndpoint, DocsLayout, DocsParameters } from '@sparks/studiov2'

import type { samples } from '../samples.ts'

type Example = DocsCodeProps['examples'][number]
declare const __API_EXAMPLES__: Record<keyof typeof samples, Example>
const examples = __API_EXAMPLES__

// Label tabs by language or status while retaining the build-time syntax tokens for each payload.
function example(name: keyof typeof samples, label: string) {
  return { ...examples[name], label }
}

const writable: DocsParametersProps['parameters'] = [
  { name: 'name', type: 'string', required: true, description: 'Order name, 2–64 characters.' },
  {
    name: 'reference',
    type: 'string',
    required: true,
    description: 'Unique, with at least one non-whitespace character. Spaces are preserved.',
  },
  { name: 'total', type: 'number', required: true, description: 'Greater than zero. Send a number without quotes.' },
  { name: 'quantity', type: 'integer', defaultValue: '1', description: 'Number of items, at least one.' },
  { name: 'enabled', type: 'boolean', defaultValue: 'true', description: 'Include the order in the default list.' },
  { name: 'description', type: 'string | null', description: 'Optional note, 1–128 characters, or null.' },
]
const fields = {
  name: 'fields',
  type: 'string',
  description: 'Comma-separated names, such as reference,total. The ID stays visible. Omit for all visible fields.',
}
const query = [
  { name: 'page[number]', type: 'integer', defaultValue: '1', description: 'First page is 1.' },
  { name: 'page[size]', type: 'integer', defaultValue: '20', description: 'Return 1–100 orders per page.' },
  { name: 'filter[enabled]', type: 'boolean', defaultValue: 'true', description: 'Use false for disabled orders.' },
  { name: 'filter[total][gte]', type: 'number', description: 'Match this amount or more. All filters must match.' },
  { name: 'sort', type: 'string', description: 'Comma-separated fields. Use -total for highest total first.' },
  fields,
]
const id = [
  {
    name: 'id',
    type: 'string',
    required: true,
    description: 'Use the UUID returned in data.id when creating the order.',
  },
]
const malformed = example('sfMalformed', '400')
const duplicate = example('sfDuplicate', '409')
const invalid = example('sfInvalid', '422')
const missing = example('sfMissing', '404')

export const operations = [
  {
    key: 'create',
    anchor: 'create-order',
    method: 'POST',
    path: '/orders',
    title: 'Create an order',
    summary: 'Send the order fields directly as JSON. The server assigns an ID and timestamps.',
    keywords: 'name reference quantity total enabled description body create 201 400 409 422',
    parameters: <DocsParameters caption="Request body · application/json" parameters={writable} />,
    requests: [example('sfCreate', 'cURL'), example('sfCreateJs', 'JavaScript')],
    responses: [example('sfCreated', '201'), malformed, duplicate, invalid],
    result: 'The new order is in data. Use its ID in subsequent requests.',
  },
  {
    key: 'list',
    anchor: 'list-orders',
    method: 'GET',
    path: '/orders',
    title: 'List orders',
    summary: 'By default, list enabled orders. Filter and sort before selecting fields.',
    keywords: 'pagination fields sort filter page number size query total 200 422',
    parameters: <DocsParameters caption="Common query parameters" parameters={query} />,
    requests: [example('sfList', 'cURL'), example('sfListJs', 'JavaScript')],
    responses: [example('sfListed', '200'), example('sfPage', '422')],
    result: 'Read the data array and meta.pagination totals. Follow links.next until it is null.',
  },
  {
    key: 'read',
    anchor: 'read-order',
    method: 'GET',
    path: '/orders/{id}',
    title: 'Read an order',
    summary: 'Look up one order by ID, including a disabled order. Replace the example ID with your own.',
    keywords: 'find retrieve id fields uuid single 200 404 422',
    parameters: (
      <>
        <DocsParameters caption="Path parameter" parameters={id} />
        <DocsParameters caption="Query parameters" parameters={[fields]} />
      </>
    ),
    requests: [example('sfRead', 'cURL'), example('sfReadJs', 'JavaScript')],
    responses: [example('sfCreated', '200'), missing, example('sfFieldset', '422')],
    result: 'The data object contains the selected fields and the order ID.',
  },
  {
    key: 'update',
    anchor: 'update-order',
    method: 'PATCH',
    path: '/orders/{id}',
    title: 'Update an order',
    summary:
      'Send only the fields that changed. Omitted fields keep their values. Replace the example ID with your own.',
    keywords: 'edit change body uuid name quantity total reference 200 400 404 409 422',
    parameters: (
      <>
        <DocsParameters caption="Path parameter" parameters={id} />
        <DocsParameters
          caption="Request body · application/json"
          parameters={writable.map(({ name, type, description }) => ({
            name,
            type,
            description,
          }))}
        />
      </>
    ),
    requests: [example('sfUpdate', 'cURL'), example('sfUpdateJs', 'JavaScript')],
    responses: [example('sfUpdated', '200'), malformed, missing, duplicate, invalid],
    result: 'The data object contains the updated order. Compare updatedAt with the previous value.',
  },
]

const groups = [
  {
    title: 'Orders',
    links: operations.map(({ method, path, title, anchor, keywords }) => ({
      title: `${method} ${path}`,
      href: `#${anchor}`,
      description: title,
      keywords,
    })),
  },
  {
    title: 'Schemas',
    links: [
      { title: 'Order', href: '#order-model', keywords: 'model orders_record name quantity reference fields' },
      {
        title: 'Errors',
        href: '#order-errors',
        keywords: 'errors validation conflict status title detail 400 404 409 422 503',
      },
    ],
  },
]

// Send readers to Scalar with the bundled contract, keeping real network traffic separate from static examples.
export function ApiReference({ model }: { model: Example }) {
  return (
    <div className="sf-docs sf-api">
      <DocsLayout
        brand="API reference"
        actions={
          <a href="./orders.openapi.json" download="orders.openapi.json">
            Download OpenAPI 3.1 ↓
          </a>
        }
        groups={groups}
        linkTarget="_self"
        currentHref=""
        title="Orders API"
        lead={
          <>
            <a href="?page=orders">Run the Orders example</a> on <code>http://127.0.0.1:3000</code>. Its routes are
            public. <a href="?page=api-browser">Check the target before sending real requests</a> in Scalar.
          </>
        }
      >
        {operations.map((operation) => (
          <section
            key={operation.key}
            id={operation.anchor}
            tabIndex={-1}
            className="sf-operation"
            aria-label={operation.title}
          >
            <div className="sf-contract">
              <h2>
                <a target="_self" href={`#${operation.anchor}`}>
                  {operation.title}
                </a>
              </h2>
              <p>{operation.summary}</p>
              {operation.parameters}
              <p>
                <strong>{operation.responses[0]?.label}</strong> · {operation.result}
              </p>
              <p>
                <a target="_self" href="#order-model">
                  Order schema
                </a>{' '}
                ·{' '}
                <a target="_self" href="#order-errors">
                  Resolve errors
                </a>
              </p>
            </div>
            <div className="sf-requests">
              <div className="sf-endpoint">
                <DocsEndpoint method={operation.method} path={operation.path} />
                <a className="sf-try" href={`./api.html?example=orders#${operation.method}${operation.path}`}>
                  Open in Scalar →
                </a>
              </div>
              <DocsCode title="Request" examples={operation.requests} />
              <DocsCode title="Response" examples={operation.responses} />
            </div>
          </section>
        ))}

        <section className="sf-contract" id="order-model" tabIndex={-1}>
          <h2>
            <a target="_self" href="#order-model">
              Order schema
            </a>
          </h2>
          <p>
            A full response adds three read-only fields to the{' '}
            <a target="_self" href="#create-order">
              request body
            </a>
            . All order fields except <code>description</code> are present unless you select a subset with{' '}
            <code>fields</code>.
          </p>
          <DocsParameters
            caption="Server-generated fields"
            parameters={[
              { name: 'id', type: 'UUID', required: true, description: 'Stable identifier for reads and updates.' },
              { name: 'createdAt', type: 'date-time', required: true, description: 'Creation time in UTC.' },
              {
                name: 'updatedAt',
                type: 'date-time',
                required: true,
                description: 'Time of the last update in UTC.',
              },
            ]}
          />
          <details>
            <summary>View the Zod model</summary>
            <DocsCode examples={[model]} />
          </details>
        </section>
        <section className="sf-contract" id="order-errors" tabIndex={-1}>
          <h2>
            <a target="_self" href="#order-errors">
              Error schema
            </a>
          </h2>
          <p>
            Each item in <code>errors</code> has a numeric <code>status</code>, a short <code>title</code> and optional{' '}
            <code>detail</code>. See the <a href="?page=errors">error reference</a> for recovery steps.
          </p>
          <ul>
            <li>
              <b>400</b> · Fix malformed JSON. Check quotes and trailing commas.
            </li>
            <li>
              <b>404</b> · Check the order ID and tenant host.
            </li>
            <li>
              <b>409</b> · The reference is taken. Read the existing order or choose a new reference.
            </li>
            <li>
              <b>422</b> · Check the body or query. A total of 0 fails validation. Use a positive number.
            </li>
            <li>
              <b>503</b> · Check service availability before retrying a write.
            </li>
          </ul>
          <h2>OpenAPI 3.1</h2>
          <p>
            Fetch <code>GET /openapi.json</code> on the application host in Solo or on{' '}
            <code>docs.&lt;deployment domain&gt;</code> in Multi. Send Multi order requests to the tenant host. The
            hostname selects the tenant. It does not authenticate the caller. See the{' '}
            <a href="?page=openapi">OpenAPI reference</a> and <a href="?page=queries">all list parameters</a>.
          </p>
        </section>
      </DocsLayout>
    </div>
  )
}
