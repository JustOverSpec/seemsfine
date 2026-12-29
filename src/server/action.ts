import type { z } from 'zod'

import type { RequestContext } from '#middleware'
import { describeSchema } from '../collections/description.ts'

export const actionMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

type ActionRoute = {
  name: string
  method: (typeof actionMethods)[number]
  path: string
}

export type Action<I extends z.core.$ZodShape, O extends z.ZodType> = ActionRoute & {
  mcp?: boolean
  input: z.ZodObject<I>
  output: O
  /** Run application logic with the current request and validated input. */
  handler: (c: RequestContext, input: z.output<z.ZodObject<I, z.core.$strict>>) => z.input<O> | Promise<z.input<O>>
}

export type RegisteredAction = ActionRoute & {
  mcp?: boolean
  routeIndex: number
  input: z.ZodObject
  output: z.ZodType
}

export type ActionDescription = ActionRoute & {
  input: z.core.JSONSchema.BaseSchema
  output: z.core.JSONSchema.BaseSchema
}

/** Publish only the wire contract so snapshots stay independent of live handlers. */
export function describeAction({ name, method, path, input, output }: RegisteredAction): ActionDescription {
  return { name, method, path, input: describeSchema(input, 'input'), output: describeSchema(output, 'output') }
}
