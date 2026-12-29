import type { z } from 'zod'

export type Schema = z.core.JSONSchema.BaseSchema

/** Keep every schema reference document-relative so clients can resolve components offline. */
export function referTo(name: string) {
  return { $ref: `#/components/schemas/${name}` }
}

/**
 * Zod emits a standalone JSON Schema. Once it moves under components.schemas, a local reference
 * such as #/$defs/address would start at the root of the entire OpenAPI document. Prefix local
 * pointers with the component path, including a bare # that points back to a recursive schema.
 *
 * Work on a copy so the application snapshot remains usable on its own. Escape the fragment for
 * URI consumers after Zod has encoded the JSON Pointer tokens, since a definition name may contain
 * both a slash and a literal #.
 */
export function describeComponent(name: string, { $schema, ...schema }: Schema): Schema {
  const root = referTo(name).$ref
  const copy = structuredClone(schema)

  /**
   * Follow only keywords whose values contain schemas. Maps such as properties can have a field
   * literally named $ref, so visit each field's schema before looking for a reference. Composition
   * keywords hold arrays, while keywords such as items can lead directly to another schema.
   *
   * Leave examples and defaults intact. A user payload like { "$ref": "#/invoices/100" } would
   * otherwise be rewritten as a link into this document.
   */
  function rebase(node: Schema | boolean | undefined) {
    if (!node || typeof node !== 'object') return
    if (node.$ref?.startsWith('#')) node.$ref = root + encodeURI(node.$ref.slice(1)).replaceAll('#', '%23')

    for (const map of [node.$defs, node.properties, node.patternProperties, node.dependentSchemas]) {
      if (map) Object.values(map).forEach(rebase)
    }

    for (const child of [
      node.items,
      node.prefixItems,
      node.oneOf,
      node.anyOf,
      node.allOf,
      node.additionalProperties,
      node.propertyNames,
      node.not,
      node.contains,
      node.if,
      node.then,
      node.else,
    ]) {
      if (Array.isArray(child)) child.forEach(rebase)
      else rebase(child)
    }
  }

  rebase(copy)

  return copy
}

/** Declare JSON for bodies and responses so clients use the media type the handlers expect. */
export function describeJson(schema: Schema) {
  return { content: { 'application/json': { schema } } }
}

/** Reuse the HTTP error envelope so clients can handle failures consistently across operations. */
export function describeError(description: string) {
  return { description, ...describeJson(referTo('errors')) }
}

/** Relax required fields only at the top level so field selection cannot weaken nested object validation. */
export function allowFieldSelection(record: Schema) {
  return {
    type: 'object' as const,
    properties: { ...record.properties },
    required: record.required?.filter((field) => field === 'id'),
    additionalProperties: false,
  }
}
