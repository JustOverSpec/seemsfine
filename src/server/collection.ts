import { z } from 'zod'

import type { Resource } from '#models'
import { Controller } from '#controllers'

export type ResourceModel = z.ZodObject<Pick<typeof Resource.shape, 'id' | 'createdAt' | 'updatedAt'>>

export type CollectionOptions<M extends ResourceModel = ResourceModel> = {
  name: string
  schema: M
  path?: string
  createInputValidator?: z.ZodObject
  updateInputValidator?: z.ZodObject
  outputValidator?: z.ZodObject
  controller?: Controller
}

/** Reuse stored values for shared fields. Only explicitly replaced validators parse output again. */
function outputField(source: z.core.$ZodType | undefined, output: z.core.$ZodType): z.core.$ZodType {
  if (output === source) return z.unknown().optional()
  if (output instanceof z.ZodObject && source instanceof z.ZodObject) return outputFields(source, output)

  // Clone containers so their output checks still apply to the projected values.
  if (output instanceof z.ZodArray && source instanceof z.ZodArray) {
    return output.clone({ ...output.def, element: outputField(source.element, output.element) })
  }
  if (output instanceof z.ZodOptional && source instanceof z.ZodOptional) {
    return output.clone({ ...output.def, innerType: outputField(source.unwrap(), output.unwrap()) })
  }
  if (output instanceof z.ZodNullable && source instanceof z.ZodNullable) {
    return output.clone({ ...output.def, innerType: outputField(source.unwrap(), output.unwrap()) })
  }

  return output
}

/** Preserve the output object's refinements while removing undeclared fields. */
function outputFields(model: z.ZodObject, output: z.ZodObject): z.ZodObject {
  const fields = Object.entries(output.shape).map(([key, field]) => [key, outputField(model.shape[key], field)])

  return output.safeExtend(Object.fromEntries(fields)).strip()
}

export class Collection<M extends ResourceModel = ResourceModel> {
  readonly name: string
  readonly schema: M
  readonly path: string
  readonly controller: Controller
  readonly createInputValidator: z.ZodObject
  readonly updateInputValidator: z.ZodObject
  readonly outputValidator: z.ZodObject
  readonly queryFields: ReadonlySet<string>
  readonly #overrides: { create?: z.ZodObject; update?: z.ZodObject }

  /** The model itself validates ordinary writes. Only custom input policies need a separate pass. */
  inputOverride(action: 'create' | 'update') {
    return this.#overrides[action]
  }

  /** Derive field validators from the shape. Whole-record refinements run after managed fields are available. */
  constructor(options: CollectionOptions<M>) {
    if (typeof options.name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(options.name)) {
      throw new TypeError('A collection name must contain only letters, digits, underscores and hyphens')
    }
    if (Object.hasOwn(options.schema.shape, 'tenantId')) throw new TypeError('A resource cannot declare tenantId')
    this.name = options.name
    this.schema = options.schema
    this.path = options.path ?? `/${this.name}`
    if (typeof this.path !== 'string' || !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(this.path)) {
      throw new TypeError('A collection path must contain only literal URL segments')
    }
    this.controller = options.controller ?? new Controller()

    const fields = z.strictObject(this.schema.shape)
    const writable = fields.omit({ id: true, createdAt: true, updatedAt: true })

    this.#overrides = { create: options.createInputValidator, update: options.updateInputValidator }
    this.createInputValidator = options.createInputValidator ?? writable
    this.updateInputValidator = options.updateInputValidator ?? writable.partial()
    const shape: z.ZodRawShape = this.schema.shape
    const output =
      options.outputValidator ??
      z.object(Object.fromEntries(Object.entries(shape).filter(([key]) => key !== 'password')))

    // A replaced output field can redact its stored value. Queries must not reveal it indirectly.
    this.queryFields = new Set(Object.keys(output.shape).filter((key) => output.shape[key] === shape[key]))
    this.outputValidator = outputFields(this.schema, output)
  }
}
