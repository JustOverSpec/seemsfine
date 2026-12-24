import type { z } from 'zod'

import type { Datastore, ListPage } from '#datastores'
import type { Resource } from '#models'
import type { Collection } from './collection.ts'
import { Records } from '#controllers/records'
import { getConfig } from '#services'

type Managed = 'id' | 'createdAt' | 'updatedAt'
export type ResourceModel = z.ZodObject<Pick<typeof Resource.shape, Managed>>
type CreateInput<M extends ResourceModel> = Omit<z.input<M>, Managed>

export class FineResource<M extends ResourceModel> {
  readonly name: string
  readonly model: M

  /** Keep the trusted handle tied to the server's current connection across reopenings. */
  constructor(
    private readonly collection: Collection<M>,
    private readonly datastore: () => Datastore,
    private readonly tenantId?: string,
  ) {
    this.name = collection.name
    this.model = collection.schema
  }

  /** Bind a resource to a single tenant in Multi deployments. */
  forTenant(tenantId: string): FineResource<M> {
    if (getConfig().deploymentMode !== 'MULTI') throw new TypeError('Tenant scopes require MULTI')
    if (this.tenantId !== undefined) throw new TypeError('The resource already has a tenant')

    return new FineResource(this.collection, this.datastore, tenantId)
  }

  /** Require an explicit owner in Multi, including for non-HTTP use. */
  #records() {
    const datastore = this.datastore()

    if (getConfig().deploymentMode === 'SOLO') return new Records(this.collection, datastore.scope({ solo: true }))
    if (this.tenantId === undefined) throw new TypeError('Use forTenant(tenantId) in MULTI')

    return new Records(this.collection, datastore.scope({ tenantId: this.tenantId }))
  }

  /** List this owner's records. */
  async list(page: ListPage) {
    return this.#records().list(page)
  }

  /** Remove a record by ID. */
  async delete(id: string) {
    return this.#records().delete(id)
  }

  /** Look up a record by ID. */
  async get(id: string) {
    return this.#records().get(id)
  }

  /** Apply the supplied changes to an existing record. */
  async update(id: string, input: Partial<CreateInput<M>>) {
    return this.#records().update(id, input)
  }

  /** Store a new record and return its parsed value. */
  async create(input: CreateInput<M>) {
    return this.#records().create(input)
  }
}
