import { z } from 'zod'

import type { Relationship } from '#datastores'
import type { ResourceModel } from '#models'
import type { ComparableFields } from './query-fields.ts'
import { Controller } from '#controllers'
import { Resource } from '#models'
import { isReadOnly } from '../models/resource.ts'
import { resolveRelationships } from '../server/startup/relationships.ts'
import { checkSchemaDeclarations } from '../server/startup/schemas.ts'
import { comparableFields } from './query-fields.ts'
import { apiIdentifierValidator, collectionPathValidator, strictInput } from './validators.ts'

export type Reference = Collection | { collection: Collection; as?: string; onDelete?: Relationship['onDelete'] }

export type CollectionOptions<M extends ResourceModel = ResourceModel> = {
  name: string
  schema: M
  path?: string
  deletable?: boolean
  parent?: Collection | { collection: Collection; as?: string; onDelete?: 'restrict' | 'cascade' }
  parentIdField?: string
  references?: Partial<Record<Exclude<keyof M['shape'], keyof ResourceModel['shape']>, Reference>>
  controller?: {
    readonly createInput?: z.ZodObject
    readonly updateInput?: z.ZodObject
    readonly omit?: readonly string[]
    /** Resolve the controller's schemas first so direct calls work before registration. */
    new (collection: Collection<M>): Controller<M>
  }
}

export class Collection<M extends ResourceModel = ResourceModel> {
  readonly name: string
  readonly schema: M
  readonly path: string
  readonly deletable: boolean
  readonly parent?: Collection
  readonly parentIdField?: string
  readonly references: Readonly<Record<string, Reference>>
  readonly inclusions = new Map<string, { field: string; target: Collection }>()
  readonly #parentOptions?: CollectionOptions['parent']
  readonly controller: Controller<M>
  readonly createInputValidator: z.ZodObject
  readonly updateInputValidator: z.ZodObject
  readonly visibleFields: ReadonlySet<string>
  readonly #overrides: { create?: z.ZodObject; update?: z.ZodObject }
  #comparableFields?: ComparableFields
  #inputSchemasReady = false

  /** Discover queryable fields on first use so lazy schemas can refer to models declared later. */
  get comparableFields() {
    this.#comparableFields ??= comparableFields(this.schema, this.visibleFields)

    return this.#comparableFields
  }

  /** Resolve registered targets by identity so a namesake cannot supply the datastore’s relationship rules. */
  async relationships(
    collections: ReadonlyMap<string, Collection>,
    inclusions = this.inclusions,
  ): Promise<Relationship[]> {
    this.ensureInputSchemasReady()

    return resolveRelationships(this, this.#parentOptions, collections, inclusions)
  }

  /**
   * Defer inspection until graph resolution so lazy schemas can refer to models declared later.
   * Cache success so direct calls on an unregistered collection inspect its declarations only once.
   */
  ensureInputSchemasReady() {
    if (this.#inputSchemasReady) return
    checkSchemaDeclarations(this, this.#overrides.create, this.#overrides.update)
    this.#inputSchemasReady = true
  }

  /** Skip a second parse for derived inputs because the full model already checks every field. */
  hasInputOverride(action: 'create' | 'update') {
    return this.#overrides[action] !== undefined
  }

  /**
   * Resolve the parent field before deriving the validators. A nested route supplies that ID even when the
   * model omits it, and a request body must never be able to choose a different parent.
   *
   * Build the input schemas from individual fields so whole-record refinements wait for the server's IDs
   * and timestamps.
   */
  constructor(options: CollectionOptions<M>) {
    if (!apiIdentifierValidator.safeParse(options.name).success) {
      throw new TypeError('A collection name must contain only letters, digits, underscores and hyphens')
    }
    if (Object.hasOwn(options.schema.shape, 'tenantId')) throw new TypeError('A resource cannot declare tenantId')
    if (options.schema.shape.enabled !== Resource.shape.enabled) {
      throw new TypeError('A collection must inherit enabled from Resource')
    }
    this.name = options.name
    this.deletable = options.deletable === true
    const path = options.path ?? `/${this.name}`

    if (!collectionPathValidator.safeParse(path).success) {
      throw new TypeError('A collection path must contain only literal URL segments')
    }

    const { parent, references = {}, controller } = options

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

      // Reusing an ancestor's parameter name would give the controller only one ID for two links.
      if (
        !apiIdentifierValidator.safeParse(field).success ||
        field === 'tenantId' ||
        isReadOnly(this.schema.shape, field) ||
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
    const writable = z.strictObject(
      Object.fromEntries(
        Object.entries(shape).filter(([name]) => name !== this.parentIdField && !isReadOnly(shape, name)),
      ),
    )
    const { createInput, updateInput, omit = [] } = controller ?? {}

    this.#overrides = { create: createInput, update: updateInput }
    this.createInputValidator = createInput ? strictInput(createInput) : writable
    // Zod applies defaults even inside partial objects. Omitted PATCH fields must never re-enable a record.
    this.updateInputValidator = updateInput
      ? strictInput(updateInput)
      : writable.partial().extend({ enabled: Resource.shape.enabled.unwrap().optional() })

    // Limit every response, selector and query to the same model fields, including results from overrides.
    this.visibleFields = new Set(Object.keys(shape).filter((field) => field !== 'password' && !omit.includes(field)))
    const ControllerClass = controller ?? Controller

    this.controller = new ControllerClass(this)
  }
}
