import type { ZodType } from 'zod'

import type { RequestContext } from '#middleware'
import { InputValidationError } from '#errors'
import { parseJson, validateInput } from './error-handler.ts'

/** Preserve query strings on reads and parse JSON for every other action method. */
export function readActionInput<T>(c: RequestContext, schema: ZodType<T>) {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return parseJson(c, schema)

  const params = new URL(c.req.url).searchParams
  const input = Object.fromEntries(params)

  if (Object.keys(input).length !== params.size) throw new InputValidationError(422, 'Repeated query parameter')

  return validateInput(input, schema)
}
