import type { CollectionDescription } from '#collections'
import type { ApplicationDescription } from '../server.ts'
import type { Schema } from './schemas.ts'
import { describeListParameters, describeSelection } from './parameters.ts'
import { allowFieldSelection, describeError, describeJson, referTo } from './schemas.ts'

export type Entry = { collection: CollectionDescription; key: string; output: Schema }

/**
 * GET can return a sparse record with optional expansions. Build that shape separately so a GET
 * fieldset cannot loosen the full record returned by a write.
 *
 * Each alias points to the target's selectable fields because the server expands only one level.
 * Using the target's full GET schema would advertise nested includes. An optional or nullable
 * foreign key can produce a literal null when the caller requests the expansion.
 */
export function describeRead(
  { collection, key, output }: Entry,
  entries: Map<string, Entry>,
  schemas: Record<string, Schema>,
) {
  const record = allowFieldSelection(output)
  const aliases: string[] = []
  const parameters = []

  /** Exclude empty names and names with commas because the fieldset parser cannot select them individually. */
  function describeFieldset(name: string, schema: Schema) {
    const names = Object.keys(schema.properties ?? {}).filter((field) => field && !field.includes(','))

    return describeSelection(name, names, 'Select visible fields. An empty value keeps only the ID if visible.')
  }

  parameters.push(describeFieldset('fields', record))

  for (const { alias, target, nullable, required } of collection.relationships) {
    const entry = entries.get(target)

    if (!alias || !entry) continue
    const name = `${entry.key}_fields`

    schemas[name] ??= allowFieldSelection(entry.output)
    record.properties[alias] = nullable || !required ? { anyOf: [referTo(name), { type: 'null' }] } : referTo(name)
    aliases.push(alias)
    parameters.push(describeFieldset(`fields[${alias}]`, entry.output))
  }
  if (aliases.length) parameters.push(describeSelection('include', aliases, 'Expand relationships one level.'))
  schemas[`${key}_read`] = record

  return parameters
}

/**
 * Share the ancestor parameters and selectable record schema between list and item GETs.
 * Only the item route needs a record ID. Multi tenant management takes that ID from the hostname
 * because /tenant addresses the registration for the current tenant.
 *
 * Even list requests can fail on a missing ancestor, tenant or included target. Only advertise scope
 * and inclusion errors where the corresponding checks run. Every GET has the primary fields selector,
 * so additional selectors indicate that the collection supports expansion.
 */
export function describePaths(
  collection: CollectionDescription,
  key: string,
  app: ApplicationDescription,
  selectors: ReturnType<typeof describeRead>,
) {
  const multi = app.deploymentMode === 'MULTI'
  const management = collection === app.tenants
  const path = collection.path.replace(/:([\w-]+)/g, '{$1}')
  const parameters = [...collection.path.matchAll(/:([\w-]+)/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  }))
  const tenantScoped = multi && !management
  const scoped = parameters.length > 0 || tenantScoped
  const expandable = selectors.length > 1
  // A cascade can reach a restricted descendant, so allow conflicts for any collection with dependants.
  const hasDependants = app.collections.some((source) =>
    source.relationships.some((link) => link.target === collection.name),
  )
  const errors = {
    ...(tenantScoped && { 403: describeError('Invalid tenant scope') }),
    503: describeError('Service unavailable'),
    default: describeError('Unexpected error'),
  }
  const readErrors = {
    ...errors,
    ...(expandable && {
      403: describeError(tenantScoped ? 'Invalid tenant scope or inclusion context' : 'Invalid inclusion context'),
    }),
  }
  const missing = { 404: describeError('Record not found') }
  const invalid = { 422: describeError('Invalid body or query') }
  const conflict = { 409: describeError('Conflict with a stored record') }
  const malformed = { 400: describeError('Malformed JSON body') }
  const data = referTo(`${key}_record`)
  const read = referTo(`${key}_read`)
  const selected = describeJson({ type: 'object', properties: { data: read }, required: ['data'] })
  const record = describeJson({ type: 'object', properties: { data }, required: ['data'] })
  const page = describeJson({
    type: 'object',
    properties: { data: { type: 'array', items: read }, links: referTo('links'), meta: referTo('meta') },
    required: ['data', 'links', 'meta'],
  })

  return {
    [path]: {
      parameters,
      get: {
        operationId: `${key}_list`,
        description:
          collection.queryFields.enabled === 'boolean'
            ? 'Only enabled records are listed by default. An explicit enabled filter replaces this default.'
            : 'Only enabled records are listed.',
        parameters: [...describeListParameters(collection), ...selectors],
        responses: {
          200: { description: 'A page of records', ...page },
          ...readErrors,
          ...invalid,
          ...((scoped || expandable) && missing),
        },
      },
      post: {
        operationId: `${key}_create`,
        requestBody: { required: true, ...describeJson(referTo(`${key}_create`)) },
        responses: {
          201: { description: 'Created record', ...record },
          ...errors,
          ...malformed,
          ...invalid,
          ...((scoped || collection.relationships.length) && missing),
          ...(collection.uniqueConstraints.length && conflict),
        },
      },
    },
    [management ? '/tenant' : `${path}/{id}`]: {
      ...(!management && {
        parameters: [...parameters, { name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      }),
      get: {
        operationId: `${key}_read`,
        parameters: selectors,
        responses: { 200: { description: 'One record', ...selected }, ...readErrors, ...missing, ...invalid },
      },
      patch: {
        operationId: `${key}_update`,
        requestBody: { required: true, ...describeJson(referTo(`${key}_update`)) },
        responses: {
          200: { description: 'Updated record', ...record },
          ...errors,
          ...malformed,
          ...missing,
          ...conflict,
          ...invalid,
        },
      },
      ...(collection.deletable && {
        delete: {
          operationId: `${key}_delete`,
          responses: {
            204: { description: 'Record deleted' },
            ...errors,
            ...missing,
            ...((management || hasDependants) && conflict),
          },
        },
      }),
    },
  }
}
