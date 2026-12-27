import { z } from 'zod'

import { NamedResource } from './resource.ts'

export const TenantResource = NamedResource.extend({
  domain: z
    .string()
    .toLowerCase()
    .regex(z.regexes.domain)
    .describe('The registered hostname of the tenant')
    .meta({ example: 'blue.seemsfine.localhost', constraints: { unique: true, indexed: true } }),
})

export type TenantResource = z.infer<typeof TenantResource>
