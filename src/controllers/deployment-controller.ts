import type { RequestContext } from '#middleware'
import type { ResourceModel } from '#models'
import { ResourceController } from './resource-controller.ts'

/** Keep framework registrations in deployment scope so tenant operations cannot reach them. */
export class DeploymentController<M extends ResourceModel> extends ResourceController<M> {
  /** Use deployment scope so registration lookups work even when the request has no tenant. */
  protected override getScopedOperations(c: RequestContext) {
    return c.var.getDatastore().getScopedOperations({ deployment: true })
  }
}
