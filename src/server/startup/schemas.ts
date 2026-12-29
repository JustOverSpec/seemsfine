import type { z } from 'zod'

import type { Collection } from '#collections'
import { isReadOnly } from '../../models/resource.ts'

/** Reject invalid declarations before a default or refinement can act on a server-owned field. */
function checkInputFields(collection: Collection, name: 'createInput' | 'updateInput', input?: z.ZodObject) {
  if (!input) return
  const controller = collection.controller.constructor.name || collection.name
  const message = `${controller}.${name} cannot include`
  const { shape } = collection.schema

  for (const field of Object.keys(input.shape)) {
    if (field === 'tenantId') throw new TypeError(`${message} the reserved tenant field '${field}'.`)
    if (field === collection.parentIdField) throw new TypeError(`${message} the parent route field '${field}'.`)
    if (!Object.hasOwn(shape, field)) throw new TypeError(`${message} the unknown field '${field}'.`)
    if (isReadOnly(shape, field)) throw new TypeError(`${message} the read-only field '${field}'.`)
  }
}

/**
 * Reject explicit conversions before writes while leaving ordinary parsing to Zod.
 * Inspect Zod definitions because trial parses can run application defaults and refinements
 * and still miss conversions that leave the sample unchanged.
 */
function rejectInputTransforms(name: string, ...schemas: (z.core.$ZodType | undefined)[]) {
  const seen = new Set<z.core.$ZodType>()

  /**
   * Inspect both the schema and its checks. Zod can mark a schema for coercion directly
   * or store a conversion such as `.trim()` as an overwrite check.
   *
   * Follow only properties that hold child schemas. Object fields, record keys and array
   * elements can each change a submitted value. Walking every property could mistake
   * examples, metadata or application callbacks for validators.
   *
   * Track schema instances in `seen` to check shared schemas once and stop at recursive links.
   */
  function visit(schema: z.core.$ZodType | null | undefined) {
    if (!schema || seen.has(schema)) return
    seen.add(schema)
    const { def } = (schema as z.core.$ZodTypes)._zod

    if (
      def.type === 'transform' ||
      def.type === 'catch' ||
      def.type === 'success' ||
      (def.type === 'pipe' && def.transform) ||
      ('coerce' in def && def.coerce) ||
      // Zod stores URL normalization on the format itself, whether used as a schema or a string check.
      ('normalize' in def && def.normalize) ||
      def.checks?.some(({ _zod: { def } }) => def.check === 'overwrite' || ('normalize' in def && def.normalize))
    ) {
      throw new TypeError(`Invalid input schema for ${name}: transformations are unsupported`)
    }
    if ('innerType' in def) visit(def.innerType)
    if (def.type === 'object') {
      Object.values(def.shape).forEach(visit)
      visit(def.catchall)
    }
    if (def.type === 'lazy') visit((schema as z.core.$ZodLazy)._zod.innerType)
    if (def.type === 'array') visit(def.element)
    if (def.type === 'union') def.options.forEach(visit)
    if (def.type === 'intersection') [def.left, def.right].forEach(visit)
    if (def.type === 'pipe') [def.in, def.out].forEach(visit)
    if (def.type === 'tuple') {
      def.items.forEach(visit)
      visit(def.rest)
    }
    if ('keyType' in def) visit(def.keyType)
    if ('valueType' in def) visit(def.valueType)
  }

  schemas.forEach(visit)
}

/**
 * Inspect the model and the original controller declarations before accepting writes. A strict input
 * schema can replace a catchall, so checking only the prepared validators could hide a transformation.
 */
export function checkSchemaDeclarations(collection: Collection, create?: z.ZodObject, update?: z.ZodObject) {
  rejectInputTransforms(collection.name, collection.schema, create, update)
  checkInputFields(collection, 'createInput', create)
  checkInputFields(collection, 'updateInput', update)
}
