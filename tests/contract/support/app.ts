import 'reflect-metadata';
import {
  Body, Controller, Get, HttpCode, HttpException, Module, NotFoundException, Param, Post, Put, Req, UseGuards,
} from '@nestjs/common';
import type { CanActivate, DynamicModule, ExecutionContext, INestApplication, LoggerService, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import {
  arrayCount, BaseService, DatabaseRules, GenericRestModule, InjectRestRuntime, MikroOrmAdapter, REST_ENDPOINTS, REST_RUNTIME,
  ResourceService, RestController, RestEndpoint, RestExceptionFilter, UserRelationRoutes, useLaravelBodies, validateRules,
} from '@charlietyn/nest-rest-generic-mikroorm';
import type {
  CacheOptions, CoreRuntime, GenericRestModuleOptions, HttpRequest, ModelRef, RestControllerOptions, ValidationRule,
} from '@charlietyn/nest-rest-generic-mikroorm';
import type { ServerResponse } from 'node:http';
import { ormOptions } from './database.js';
import type { Database } from './database.js';
import { AuditNotes, Categories, ProductPrices, Products, Reviews, Skills, Tags, UserProfiles, Users } from './entities.js';
import { CatalogValidator } from './laravel-rules.js';
import { catalogRules } from './rules.js';

/** Identity from `Authorization: Bearer user-<id>`. */
class BearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: unknown }>();
    const id = /^Bearer user-(\d+)$/.exec(request.headers['authorization'] ?? '')?.[1];
    if (id === undefined) {
      const [message, context_] = request.headers['authorization']
        ? ['Invalid token structure', 'jwt_verification']
        : ['Authentication required', 'missing_credentials'];
      throw new HttpException({ error: 'AUTHENTICATION_FAILED', message, context: context_ }, 401);
    }
    request.user = { id: Number(id) };
    return true;
  }
}

interface ResourceDeclaration extends RestControllerOptions {
  path: string;
  model: ModelRef;
  cache?: CacheOptions;
}

const PRODUCT_RELATIONS = {
  product_prices: { relation: 'productPrices' },
  reviews: { reparent: true },
  tags: { pivotColumns: ['position', 'is_primary'] },
} as const;

const RESOURCES: readonly ResourceDeclaration[] = [
  { path: 'catalog/products', model: Products, relations: PRODUCT_RELATIONS },
  { path: 'catalog/categories', model: Categories, relations: { categories: {}, products: {} } },
  { path: 'catalog/tags', model: Tags },
  { path: 'catalog/reviews', model: Reviews },
  { path: 'catalog/skills', model: Skills },
  { path: 'catalog/user-profiles', model: UserProfiles },
  { path: 'catalog/product-prices', model: ProductPrices },
  { path: 'catalog/audit-notes', model: AuditNotes },
  { path: 'rgc/categories', model: Categories },
  { path: 'rgc/users', model: Users },
  { path: 'rgc/cached/tags', model: Tags, cache: { enabled: true, ttl: 300 } },
];

export class CatalogController extends RestController {}

function resource({ path, model, cache, ...options }: ResourceDeclaration) {
  @UseGuards(BearerGuard)
  @Controller(`admin/${path}`)
  class Resource extends CatalogController {
    constructor(@InjectRestRuntime() runtime: CoreRuntime) {
      super(new BaseService(runtime, model as Type<object>, cache ? { cache } : {}), options);
    }
  }
  return Resource;
}

@UseGuards(BearerGuard)
@Controller('admin/catalog/users')
@UserRelationRoutes('skills')
class UsersController extends RestController {
  constructor(@InjectRestRuntime() runtime: CoreRuntime) {
    super(new ResourceService(runtime, Users), {
      relations: {
        skills: { pivotColumns: ['level', 'certified', 'note'] },
        user_profiles: { relation: 'userProfiles' },
        reviews: {},
      },
    });
  }
}

@UseGuards(BearerGuard)
@Controller('admin/rgc/products')
class LibraryProducts extends RestController {
  private readonly silent: ResourceService;
  private readonly strict: ResourceService;

  constructor(@InjectRestRuntime() runtime: CoreRuntime) {
    // The library's own routes: assignments, not records.
    const tags = { ...PRODUCT_RELATIONS.tags, writes: 'links' } as const;
    super(new ResourceService(runtime, Products), {
      relations: { ...PRODUCT_RELATIONS, tags, reviews: { writes: 'links' } },
    });
    this.silent = new ResourceService(runtime, Products, { fieldWriteMode: 'silent' });
    this.strict = new ResourceService(runtime, Products, { fieldWriteMode: 'strict' });
  }

  @Put(':id/role-silent')
  @RestEndpoint(REST_ENDPOINTS.update)
  roleSilent(@Req() request: HttpRequest, @Param('id') id: string): Promise<unknown> {
    return this.silent.update(id, request.body, this.context(request));
  }

  @Put(':id/role-strict')
  @RestEndpoint(REST_ENDPOINTS.update)
  async roleStrict(@Req() request: HttpRequest, @Param('id') id: string): Promise<unknown> {
    return this.strict.update(id, request.body, this.context(request));
  }
}

function ruleFixtures(rules: DatabaseRules) {
  const pivot = { model: Products, relation: 'tags', owner: 1, column: 'name' };
  const slug = { model: Categories, column: 'slug', arrayKey: 'categories', conditions: { parent_id: 1 } };
  const fixtures: Readonly<Record<string, Readonly<Record<string, readonly ValidationRule[]>>>> = {
    'array-count-between': { items: [arrayCount({ min: 2, max: 3 })] },
    'array-count-min': { items: [arrayCount({ min: 2 })] },
    'array-count-max': { items: [arrayCount({ max: 2 })] },
    'array-count-exact': { items: [arrayCount({ min: 2, max: 2 })] },
    'ids-exist': { ids: [rules.idsExist({ model: Products })] },
    'ids-exist-active': { ids: [rules.idsExist({ model: Products, conditions: { is_active: true } })] },
    'ids-exist-soft': { ids: [rules.idsExistNotDeleted({ model: Products })] },
    'ids-not-deleted': { ids: [rules.idsExistNotDeleted({ model: Products })] },
    'ids-any-status': { ids: [rules.idsExistWithAnyStatus({ model: Products, statuses: ['active', 'draft'] })] },
    'ids-date-range': {
      ids: [
        rules.idsExistWithDateRange({
          model: Products,
          dateColumn: 'released_on',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
        }),
      ],
    },
    'ids-custom-query': {
      ids: [
        rules.idsMatching({
          model: Products,
          where: { kind: 'condition', column: 'stock', operator: 'gt', value: 0 },
        }),
      ],
    },
    'unique-composite': { 'categories.*.slug': [rules.uniqueCompositeInArray(slug)] },
    'unique-composite-ignore': {
      'categories.*.slug': [rules.uniqueCompositeInArray({ ...slug, ignoreField: 'id' })],
    },
    'unique-in-pivot': { name: [rules.uniqueInPivot(pivot)] },
    'unique-in-pivot-array': {
      'tags.*.name': [rules.uniqueInPivotArray({ ...pivot, arrayKey: 'tags', ignoreField: 'id' })],
    },
  };
  return fixtures;
}

@Controller('admin')
class LibraryRules {
  private readonly fixtures: ReturnType<typeof ruleFixtures>;

  constructor(@InjectRestRuntime() runtime: CoreRuntime) {
    this.fixtures = ruleFixtures(new DatabaseRules(runtime.adapter));
  }

  @Get('catalog')
  root(): unknown {
    return { message: 'catalog' };
  }

  @Post('rgc/rules/:rule')
  @HttpCode(200)
  async check(@Param('rule') name: string, @Body() body: Record<string, unknown> | undefined): Promise<unknown> {
    const checks = this.fixtures[name];
    if (!checks) throw new NotFoundException();
    await validateRules(body ?? {}, checks);
    return { success: true };
  }
}

/** Stands for the application's own login: the contract only needs a token per seeded user. */
@Controller('admin/login')
class Login {
  constructor(@InjectRestRuntime() private readonly runtime: CoreRuntime) {}

  @Post()
  @HttpCode(200)
  async login(@Body() { email }: { email?: string }): Promise<{ token: string }> {
    const { reads, metadata } = this.runtime.adapter;
    const [user] = await reads.find({
      model: metadata.describe(Users),
      columns: [{ column: 'id', as: 'id' }],
      where: { kind: 'condition', column: 'email', operator: 'eq', value: email ?? '' },
      order: [],
    });
    if (!user) throw new HttpException('Unknown user.', 401);
    return { token: `user-${String(user['id'])}` };
  }
}

@Module({})
class CatalogModule {}

export interface CatalogApp {
  app: INestApplication;
  adapter: MikroOrmAdapter;
  runtime: CoreRuntime;
  validator: CatalogValidator;
  /** Lines the server logged: what a client must not see. */
  logs: string[];
}

/** The contract's application on two MikroORM contexts, `main` and `aux`, of real databases. */
export async function createCatalogApp(database: Database, options: GenericRestModuleOptions = {}): Promise<CatalogApp> {
  const logs: string[] = [];
  const record = (...values: unknown[]): void => void logs.push(values.map(String).join(' '));
  const logger: LoggerService = { log: () => undefined, warn: record, error: record };
  const module: DynamicModule = {
    module: CatalogModule,
    imports: [
      // Without the ORM's middleware the global manager must never be needed: the adapter forks its own.
      MikroOrmModule.forRoot({ ...ormOptions(database, 'main'), registerRequestContext: false }),
      MikroOrmModule.forRoot({ ...ormOptions(database, 'aux'), registerRequestContext: false }),
      GenericRestModule.forRoot({
        connections: ['main', 'aux'],
        userModel: Users,
        // The recorded Laravel routes have no role.filter middleware. The two that do set their own mode.
        fieldWriteMode: 'off',
        validator: (adapter) => new CatalogValidator(adapter, catalogRules),
        ...options,
      }),
    ],
    controllers: [Login, LibraryRules, UsersController, LibraryProducts, ...RESOURCES.map(resource)],
  };
  const app = await NestFactory.create(module, { logger });
  // Laravel names no charset for JSON; Express adds one.
  app.use((_request: unknown, response: ServerResponse, next: () => void) => {
    const setHeader = response.setHeader.bind(response);
    response.setHeader = (name, value) =>
      setHeader(name, value === 'application/json; charset=utf-8' ? 'application/json' : value);
    next();
  });
  useLaravelBodies(app);
  app.useGlobalFilters(app.get(RestExceptionFilter));
  const runtime = app.get<CoreRuntime>(REST_RUNTIME);
  return { app, adapter: app.get(MikroOrmAdapter), runtime, validator: runtime.validator as CatalogValidator, logs };
}
