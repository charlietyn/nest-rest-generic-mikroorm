export * from './core/index.js';
export * from './adapter/mikro-orm.adapter.js';
export type { OrmInstance } from './adapter/contexts.js';
export { RestPivot, registerPivotOptions } from './adapter/pivot-options.js';
export type { PivotOptions } from './adapter/pivot-options.js';
export * from './base/base.service.js';
export { registerRestEntity, RestGenericEntity } from './model/rest-entity.js';
export type { RestEntityOptions } from './model/rest-entity.js';
export * from './module/generic-rest.module.js';

// Names of version 1.
export { ReadCache as RgcCacheService } from './core/cache.js';
export { DEFAULT_CORE_CONFIG as DEFAULT_CONFIG, resolveCoreConfig as mergeConfig } from './core/config.js';
export type { CoreConfig as RestGenericConfig } from './core/config.js';
