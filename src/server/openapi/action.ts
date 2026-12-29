import type { ActionDescription } from '../action.ts'
import type { Schema } from './schemas.ts'
import { describeComponent, describeError, describeJson, referTo } from './schemas.ts'

/** Publish the declared result inside the same data envelope returned by the HTTP handler. */
export function describeOperation(action: ActionDescription, schemas: Record<string, Schema>) {
  const input = `${action.name}_input`
  const output = `${action.name}_output`

  const query = action.method === 'GET'
  const schema = describeComponent(input, action.input)

  schemas[input] = schema
  schemas[output] = describeComponent(output, action.output)

  return {
    operationId: action.name,
    ...(query
      ? {
          parameters: Object.entries(schema.properties ?? {}).map(([name, field]) => ({
            name,
            in: 'query',
            required: schema.required?.includes(name) ?? false,
            schema: field,
          })),
        }
      : { requestBody: { required: true, ...describeJson(referTo(input)) } }),
    responses: {
      200: {
        description: 'Action result',
        ...describeJson({ type: 'object', properties: { data: referTo(output) }, required: ['data'] }),
      },
      ...(!query && { 400: describeError('Malformed JSON body') }),
      422: describeError('Invalid body or query'),
      500: describeError('Unexpected error'),
    },
  }
}
