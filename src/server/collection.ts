import { z } from 'zod'

import type { Relationship } from '#datastores'
import type { Resource } from '#models'
import type { ComparableFields } from '#web'
import { Controller } from '#controllers'
import { comparableFields } from '#web'

export type ResourceModel = typeof Resource

type Reference = Collection | { collection: Collection; as?: string; onDelete?: Relationship['onDelete'] }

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
  /** Construct one controller after the collection has initialized its validators. */
  controller?: new (
    collection: Collection<M>,
  ) => Controller<M>
}

/** Reuse stored values for shared fields. Only explicitly replaced validators parse output again. */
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

/** Preserve the output object's refinements while removing undeclared fields. */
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

  /** Resolve lazy field schemas once, when a route or controller first lists this collection. */
  get comparableFields() {
    this.#comparableFields ??= comparableFields(this.schema, this.queryFields)

    return this.#comparableFields
  }

  /** Resolve targets by identity after registration and describe the stored UUID fields to the datastore. */
  async relationships(collections: ReadonlyMap<string, Collection>): Promise<Relationship[]> {
    const rules: Relationship[] = []
    const aliases = new Set<string>()

    this.inclusions.clear()

    /** A reference must point to the actual registered instance, even if another collection shares its name. */
    const resolve = async (field: string, reference: Reference, parent: boolean) => {
      const target = reference instanceof Collection ? reference : reference?.collection
      const policy = reference instanceof Collection ? undefined : reference?.onDelete
      const onDelete = policy === undefined ? 'restrict' : policy
      const message = `Invalid relationship ${this.name}.${field}`

      if (!(target instanceof Collection)) throw new TypeError(`${message}: expected a collection`)
      if (collections.get(target.name) !== target) throw new TypeError(`${message}: unregistered target ${target.name}`)
      if (!parent && field === this.parentIdField) throw new TypeError(`${message}: already managed by the parent`)
      if (!Object.hasOwn(this.schema.shape, field) || ['id', 'createdAt', 'updatedAt'].includes(field))
        throw new TypeError(`${message}: expected an application field`)

      const shape: z.ZodRawShape = this.schema.shape
      const declared = shape[field]
      let schema = declared
      let required = true
      let nullable = false

      while (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
        if (schema instanceof z.ZodOptional) required = false
        else nullable = true
        schema = schema.unwrap()
      }
      if (!(schema instanceof z.ZodUUID || (schema instanceof z.ZodString && schema.format === 'uuid')))
        throw new TypeError(`${message}: expected a UUID`)

      // z.uuid() stores its version on the schema, while z.string().uuid() adds a UUID check.
      for (const check of [schema, ...(schema.def.checks ?? [])]) {
        if (check instanceof z.ZodUUID && check._zod.def.version && check._zod.def.version !== 'v4')
          throw new TypeError(`${message}: managed IDs are UUID version 4`)
      }
      if (parent && (!required || nullable)) throw new TypeError(`${message}: the parent ID is required`)
      if (onDelete !== 'restrict' && onDelete !== 'cascade' && !(onDelete === 'setNull' && nullable))
        throw new TypeError(`${message}: invalid onDelete policy`)
      if (onDelete === 'setNull' && (!declared || !(await z.safeParseAsync(declared, null)).success))
        throw new TypeError(`${message}: setNull requires a field that accepts null`)
      const alias =
        reference instanceof Collection || reference.as === undefined ? field.replace(/Id$/, '') : reference.as

      if (
        typeof alias !== 'string' ||
        !/^[a-zA-Z0-9_-]+$/.test(alias) ||
        Object.hasOwn(Object.prototype, alias) ||
        Object.hasOwn(shape, alias) ||
        Object.hasOwn(this.outputValidator.shape, alias) ||
        aliases.has(alias)
      ) {
        throw new TypeError(`${message}: invalid or conflicting inclusion name`)
      }
      aliases.add(alias)
      if (this.queryFields.has(field)) this.inclusions.set(alias, { field, target })
      rules.push({ field, target: target.name, onDelete, required, nullable, parent })
    }

    if (this.#parentOptions && this.parentIdField) await resolve(this.parentIdField, this.#parentOptions, true)

    for (const [field, reference] of Object.entries(this.references)) await resolve(field, reference, false)

    return rules
  }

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
        typeof field !== 'string' ||
        !/^[a-zA-Z0-9_-]+$/.test(field) ||
        ['id', 'createdAt', 'updatedAt', 'tenantId'].includes(field) ||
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
    const managed: Record<string, true> = { id: true, createdAt: true, updatedAt: true }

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
