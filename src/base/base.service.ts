import type { EntityClass, EntitySchema } from '@mikro-orm/core';
import { ResourceService } from '../core/resource-service.js';
import type { ResourceOptions } from '../core/resource-service.js';
import type { CoreRuntime } from '../core/runtime.js';

/**
 * Service of one entity: listing, reading, writing, trees and exports come from the shared core.
 *
 * ```ts
 * @Injectable()
 * export class ProductsService extends BaseService<Product> {
 *   constructor(@InjectRestRuntime() runtime: CoreRuntime) {
 *     super(runtime, Product);
 *   }
 * }
 * ```
 */
export class BaseService<T extends object = object> extends ResourceService {
  constructor(runtime: CoreRuntime, entity: EntityClass<T> | EntitySchema<T> | string, options: ResourceOptions = {}) {
    super(runtime, entity, options);
  }
}
