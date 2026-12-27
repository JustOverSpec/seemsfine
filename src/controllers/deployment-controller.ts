import type { ResourceModel } from '#collections'
import type { RequestContext } from '#middleware'
import { ResourceController } from './resource-controller.ts'

/** Only framework collections use this controller. A deployment never owns tenant application records. */
export class DeploymentController<M extends ResourceModel> extends ResourceController<M> {
  /** Read and write registrations independently of the host's tenant ownership. */
  protected override getScopedOperations(c: RequestContext) {
    return c.var.getDatastore().getScopedOperations({ deployment: true })
  }
}
