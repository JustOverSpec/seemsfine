import { z } from 'zod'

import { NamedResource } from './resource.ts'

export const TenantResource = NamedResource.extend({
  domain: z
    .string()
    .lowercase('Tenant domains must be lowercase.')
    .regex(z.regexes.domain)
    .describe('The tenant hostname in lowercase to match URL host lookups')
    .meta({ example: 'blue.seemsfine.localhost', constraints: { unique: true, indexed: true } }),
})

export type TenantResource = z.infer<typeof TenantResource> // Type of a validated tenant record.
export type TenantResourceModel = typeof TenantResource // Type of the Zod schema used to define a collection.
