import { z } from 'zod'

import type { Relationship } from '#datastores'
import type { Resource } from '#models'
import type { ComparableFields } from './query-fields.ts'
import { Controller } from '#controllers'
import { comparableFields } from './query-fields.ts'
import { resolveRelationships } from './relationships.ts'

export type ResourceModel = typeof Resource

export type Reference = Collection | { collection: Collection; as?: string; onDelete?: Relationship['onDelete'] }

export type CollectionOptions<M extends ResourceModel = ResourceModel> = {
  name: string
  schema: M
  path?: string
  parent?: Collection | { collection: Collection; as?: string; onDelete?: 'restrict' | 'cascade' }
  parentIdField?: string
  references?: Partial<Record<Exclude<keyof M['shape'], keyof ResourceModel['shape']>, Reference>>
  createInputValidator?: z.ZodObject
  updateInputValidator?: z.ZodObject
  outputValidator?: z.ZodObject
  /** Build the controller after its validators so it can handle direct calls before registration. */
  controller?: new (
    collection: Collection<M>,
  ) => Controller<M>
}

export const managedFields = { id: true, createdAt: true, updatedAt: true } as const

/** Keep collection names, inclusion aliases and parent parameters safe as literal URL segments. */
export function isName(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value)
}

/** Reuse stored values for shared fields so only replacement validators can transform them again. */
function outputField(source: z.core.$ZodType | undefined, output: z.core.$ZodType): z.core.$ZodType {
  if (output === source) return z.unknown().optional()
  if (output instanceof z.ZodObject && source instanceof z.ZodObject) return outputFields(source, output)

  // Clone containers so their output checks still apply to the projected values.
  if (output instanceof z.ZodArray && source instanceof z.ZodArray) {
    return z.clone(output, { ...output.def, element: outputField(source.element, output.element) })
  }
  if (
    (output instanceof z.ZodOptional && source instanceof z.ZodOptional) ||
    (output instanceof z.ZodNullable && source instanceof z.ZodNullable)
  ) {
    return z.clone(output, { ...output.def, innerType: outputField(source.unwrap(), output.unwrap()) })
  }

  return output
}

/** Strip undeclared fields so legacy data stays private while the output object still runs its refinements. */
function outputFields(model: z.ZodObject, output: z.ZodObject): z.ZodObject {
  const fields = Object.entries(output.shape).map(([key, field]) => [key, outputField(model.shape[key], field)])

  return output.safeExtend(Object.fromEntries(fields)).strip()
}

export class Collection<M extends ResourceModel = ResourceModel> {
  readonly name: string
  readonly schema: M
  readonly path: string
  readonly parent?: Collection
  readonly parentIdField?: string
  readonly references: Readonly<Record<string, Reference>>
  readonly inclusions = new Map<string, { field: string; target: Collection }>()
  readonly #parentOptions?: CollectionOptions['parent']
  readonly controller: Controller<M>
  readonly createInputValidator: z.ZodObject
  readonly updateInputValidator: z.ZodObject
  readonly outputValidator: z.ZodObject
  readonly queryFields: ReadonlySet<string>
  readonly #overrides: { create?: z.ZodObject; update?: z.ZodObject }
  #comparableFields?: ComparableFields

  /** Wait until the first list query so lazy schemas can refer to models declared later. */
  get comparableFields() {
    this.#comparableFields ??= comparableFields(this.schema, this.queryFields)

    return this.#comparableFields
  }

  /** Resolve registered targets by identity so a namesake cannot supply the datastore’s relationship rules. */
  async relationships(collections: ReadonlyMap<string, Collection>): Promise<Relationship[]> {
    return resolveRelationships(this, this.#parentOptions, collections)
  }

  /** The model itself validates ordinary writes. Only custom input policies need a separate pass. */
  inputOverride(action: 'create' | 'update') {
    return this.#overrides[action]
  }

  /** Derive input validators from the shape so whole-record checks can wait for server-managed fields. */
  constructor(options: CollectionOptions<M>) {
    if (!isName(options.name)) {
      throw new TypeError('A collection name must contain only letters, digits, underscores and hyphens')
    }
    if (Object.hasOwn(options.schema.shape, 'tenantId')) throw new TypeError('A resource cannot declare tenantId')
    this.name = options.name
    const path = options.path ?? `/${this.name}`

    if (typeof path !== 'string' || !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path)) {
      throw new TypeError('A collection path must contain only literal URL segments')
    }

    const { parent, references = {} } = options

    if (
      !references ||
      typeof references !== 'object' ||
      (Object.getPrototypeOf(references) !== Object.prototype && Object.getPrototypeOf(references) !== null)
    ) {
      throw new TypeError('Expected references to be a map of fields to collections')
    }
    this.references = { ...references }
    if (parent !== undefined) {
      this.#parentOptions = parent instanceof Collection ? { collection: parent } : { ...parent }
      this.parent = this.#parentOptions.collection
      if (!(this.parent instanceof Collection)) throw new TypeError('A parent must be a collection')
    }
    if (options.parentIdField !== undefined && !this.parent) throw new TypeError('parentIdField requires a parent')
    this.path = path
    this.schema = options.schema
    if (this.parent) {
      const { name } = this.parent
      const field =
        options.parentIdField === undefined
          ? `${name.length > 1 ? name.replace(/s$/, '') : name}Id`
          : options.parentIdField

      if (
        !isName(field) ||
        field === 'tenantId' ||
        Object.hasOwn(managedFields, field) ||
        Object.hasOwn(Object.prototype, field) ||
        this.parent.path.split('/').includes(`:${field}`)
      ) {
        throw new TypeError(`Invalid or repeated parent ID field for ${this.name}`)
      }
      this.parentIdField = field
      this.path = `${this.parent.path}/:${field}${path}`
      if (!Object.hasOwn(this.schema.shape, field)) {
        const extended: z.ZodObject = this.schema.safeExtend({ [field]: z.uuid() })

        this.schema = extended.meta(this.schema.meta() ?? {}) as M
      }
    }

    const shape: z.ZodRawShape = this.schema.shape
    const fields = z.strictObject(shape)
    const managed: Record<string, true> = { ...managedFields }

    if (this.parentIdField) managed[this.parentIdField] = true
    const writable = fields.omit(managed)
    const output =
      options.outputValidator ?? (Object.hasOwn(shape, 'password') ? fields.omit({ password: true }) : fields)

    this.#overrides = { create: options.createInputValidator, update: options.updateInputValidator }
    this.createInputValidator = this.#overrides.create ?? writable
    this.updateInputValidator = this.#overrides.update ?? writable.partial()

    // A replaced output field can redact its stored value. Queries must not reveal it indirectly.
    this.queryFields = new Set(Object.keys(output.shape).filter((key) => output.shape[key] === shape[key]))
    this.outputValidator = outputFields(this.schema, output)

    const ControllerClass = options.controller ?? Controller

    this.controller = new ControllerClass(this)
  }
}
