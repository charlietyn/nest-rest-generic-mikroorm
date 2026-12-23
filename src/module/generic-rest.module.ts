import { Inject, Module } from '@nestjs/common';
import type { DynamicModule, InjectionToken, OptionalFactoryDependency, Provider } from '@nestjs/common';
import { getMikroORMToken } from '@mikro-orm/nestjs';
import { MikroORM } from '@mikro-orm/core';
import { MikroOrmAdapter } from '../adapter/mikro-orm.adapter.js';
import { ReadCache } from '../core/cache.js';
import { RestExceptionFilter } from '../core/exception-filter.js';
import type { RequestValidator } from '../core/request-validator.js';
import { createCoreRuntime } from '../core/runtime.js';
import type { CoreRuntime, CoreRuntimeOptions } from '../core/runtime.js';

/** Token of the {@link CoreRuntime} every `BaseService` receives. */
export const REST_RUNTIME = Symbol.for('nest-rest-generic-mikroorm:runtime');
/** Token of the resolved options. */
export const REST_GENERIC_CONFIG = Symbol.for('nest-rest-generic-mikroorm:config');

export const InjectRestRuntime = (): ParameterDecorator & PropertyDecorator => Inject(REST_RUNTIME);

/** `config` holds limits, cache and policies; the rest are the collaborators of the runtime. */
export interface GenericRestModuleOptions extends Omit<CoreRuntimeOptions, 'adapter' | 'validator'> {
  /** The validator, or how to build one that needs the database. */
  validator?: RequestValidator | ((adapter: MikroOrmAdapter) => RequestValidator);
}

interface Registration {
  /** `contextName` of each MikroORM instance to use. Without it, the only (default) one. */
  connections?: readonly string[];
  global?: boolean;
}

export interface GenericRestModuleAsyncOptions extends Registration {
  imports?: DynamicModule['imports'];
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  useFactory: (...args: never[]) => Promise<GenericRestModuleOptions> | GenericRestModuleOptions;
}

/** Provides one runtime over the application's MikroORM instances. */
@Module({})
export class GenericRestModule {
  static forRoot({ connections, global, ...options }: GenericRestModuleOptions & Registration = {}): DynamicModule {
    return register({ provide: REST_GENERIC_CONFIG, useValue: options }, { connections, global });
  }

  static forRootAsync({ connections, global, imports, inject, useFactory }: GenericRestModuleAsyncOptions): DynamicModule {
    const config: Provider = { provide: REST_GENERIC_CONFIG, inject: inject ?? [], useFactory };
    return { ...register(config, { connections, global }), imports: imports ?? [] };
  }
}

function register(config: Provider, { connections, global }: { [K in keyof Registration]: Registration[K] | undefined }): DynamicModule {
  const adapter: Provider = {
    provide: MikroOrmAdapter,
    inject: [REST_GENERIC_CONFIG, ...(connections?.length ? connections.map(getMikroORMToken) : [MikroORM])],
    useFactory: (options: GenericRestModuleOptions, ...instances: MikroORM[]) => {
      const names = connections?.length ? connections : instances.map((orm) => orm.config.get('contextName'));
      return new MikroOrmAdapter(Object.fromEntries(instances.map((orm, index) => [names[index] ?? 'default', orm])), {
        ...(options.onBackgroundError ? { onCallbackError: options.onBackgroundError } : {}),
      });
    },
  };
  const runtime: Provider = {
    provide: REST_RUNTIME,
    inject: [REST_GENERIC_CONFIG, MikroOrmAdapter],
    useFactory: ({ validator, ...options }: GenericRestModuleOptions, orm: MikroOrmAdapter): CoreRuntime =>
      createCoreRuntime({
        ...options,
        adapter: orm,
        ...(validator ? { validator: typeof validator === 'function' ? validator(orm) : validator } : {}),
      }),
  };
  return {
    module: GenericRestModule,
    global: global ?? true,
    providers: [
      config,
      adapter,
      runtime,
      { provide: ReadCache, inject: [REST_RUNTIME], useFactory: ({ cache }: CoreRuntime) => cache },
      {
        provide: RestExceptionFilter,
        inject: [MikroOrmAdapter, REST_RUNTIME],
        useFactory: (orm: MikroOrmAdapter, { config: { errors } }: CoreRuntime) =>
          new RestExceptionFilter({ envelope: errors.envelope, driverError: (error) => orm.driverError(error) }),
      },
    ],
    exports: [REST_GENERIC_CONFIG, MikroOrmAdapter, REST_RUNTIME, ReadCache, RestExceptionFilter],
  };
}
