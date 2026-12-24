import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EntitySchema, MikroORM } from '@mikro-orm/core';
import {
  BaseService,
  MikroOrmAdapter,
  SYSTEM_CONTEXT,
  createCoreRuntime,
  registerModelOptions,
} from '@charlietyn/nest-rest-generic-mikroorm';
import type { CoreRuntime, RequestContext, Row } from '@charlietyn/nest-rest-generic-mikroorm';
import { AuditNotes, Categories, MAIN_ENTITIES, Products, Tags, Users } from '../contract/support/entities.js';
import { DATABASE } from '../contract/support/client.js';
import { createDatabases, ormOptions, resetDatabase } from '../contract/support/database.js';
import type { Connection } from '../contract/support/database.js';
import { QueryCounter } from '../contract/support/query-counter.js';

// Real databases, two contexts, and what the driver itself sends.

/** `products` again, with the relation to the other database that the contract's model does not declare. */
class CatalogProduct {}
const CATALOG_PRODUCT = new EntitySchema({
  class: CatalogProduct,
  tableName: 'products',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    sku: { type: 'string' },
    name: { type: 'string' },
    price: { type: 'decimal', precision: 12, scale: 2 },
    category: { kind: 'm:1', entity: () => Categories, fieldName: 'category_id', nullable: true },
    reviews: { kind: '1:m', entity: () => CatalogReview, mappedBy: 'product' },
    tags: { kind: 'm:n', entity: () => Tags, pivotEntity: () => CatalogProductTag, joinColumn: 'product_id', inverseJoinColumn: 'tag_id' },
  },
} as never);
class CatalogReview {}
const CATALOG_REVIEW = new EntitySchema({
  class: CatalogReview,
  tableName: 'reviews',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    product: { kind: 'm:1', entity: () => CatalogProduct, fieldName: 'product_id' },
    user: { kind: 'm:1', entity: () => Users, fieldName: 'user_id', nullable: true },
    rating: { type: 'integer' },
  },
} as never);
class CatalogProductTag {}
const CATALOG_PRODUCT_TAG = new EntitySchema({
  class: CatalogProductTag,
  tableName: 'product_tags',
  properties: {
    product: { kind: 'm:1', entity: () => CatalogProduct, fieldName: 'product_id', primary: true },
    tag: { kind: 'm:1', entity: () => Tags, fieldName: 'tag_id', primary: true },
    position: { type: 'integer' },
  },
} as never);
registerModelOptions(CatalogReview, { relations: ['user', 'product'] });
registerModelOptions(CatalogProduct, {
  relations: ['category', 'reviews', 'tags', 'notes'],
  crossConnectionRelations: {
    notes: { kind: 'hasMany', target: () => AuditNotes, localKey: 'id', foreignKey: 'product_id' },
  },
});

const open = (connection: Connection, extra?: Parameters<typeof ormOptions>[2]) => MikroORM.init(ormOptions(DATABASE, connection, extra));
let main: Awaited<ReturnType<typeof open>>;
let aux: typeof main;
let adapter: MikroOrmAdapter;
let runtime: CoreRuntime;
let products: BaseService;
let tags: BaseService;
const counter = new QueryCounter(DATABASE);
const rows = (page: Row): Row[] => page['data'] as Row[];
const reset = () => resetDatabase(DATABASE, { main, aux });

beforeAll(async () => {
  await createDatabases(DATABASE);
  main = await open('main', {
    entities: [...MAIN_ENTITIES, CATALOG_PRODUCT, CATALOG_REVIEW, CATALOG_PRODUCT_TAG],
    discovery: { checkDuplicateTableNames: false },
  });
  aux = await open('aux');
  adapter = new MikroOrmAdapter({ main, aux });
  runtime = createCoreRuntime({ adapter });
  products = new BaseService(runtime, CatalogProduct);
  tags = new BaseService(runtime, Tags);
});
afterAll(async () => {
  await main.close(true);
  await aux.close(true);
});
beforeEach(reset);

describe('queries sent to the driver', () => {
  const RELATIONS = ['category', 'reviews.user', 'tags', 'notes'];

  /** `size` products, each with its own category, two reviews by users, two tags and a note on the other database. */
  async function grow(size: number): Promise<void> {
    const ids = Array.from({ length: size }, (_, index) => index + 1000);
    // SQL Server takes at most 1000 rows in one insert.
    for (let from = 0; from < size; from += 500) await growBy(ids.slice(from, from + 500));
  }

  async function growBy(ids: readonly number[]): Promise<void> {
    const em = main.em.fork();
    await em.insertMany(Categories, ids.map((id) => ({ id, name: `c${id}`, slug: `c${id}`, position: 0 })));
    await em.insertMany(Users, ids.map((id) => ({ id, name: `u${id}`, email: `u${id}@example.test`, password: 'x', is_active: true })));
    await em.insertMany(Tags, ids.map((id) => ({ id, name: `t${id}` })));
    await em.insertMany(CatalogProduct, ids.map((id) => ({ id, sku: `s${id}`, name: `p${id}`, price: '1.00', category: id })));
    await em.insertMany(CatalogReview, ids.flatMap((id) => [
      { id: id * 2, product: id, user: id, rating: 5 },
      { id: id * 2 + 1, product: id, user: 1, rating: 4 },
    ]));
    await em.insertMany(CatalogProductTag, ids.flatMap((id) => [
      { product: id, tag: id, position: 1 },
      { product: id, tag: 1, position: 2 },
    ]));
    await aux.em.fork().insertMany(AuditNotes, ids.map((id) => ({ id, product_id: id, code: `n${id}`, message: 'm', severity: 1 })));
  }

  it.each([1, 10, 100, 1000])('does not send more for %i rows', async (size) => {
    await grow(size);
    const read = (service: BaseService) =>
      counter.during(() => service.list({ relations: RELATIONS, oper: ['id|>=|1000'], orderby: [{ id: 'asc' }] }));
    // MikroORM sends no bound parameters, so a batch may carry any number of keys.
    const oneBatch = createCoreRuntime({ adapter, config: { relations: { batchSize: 5000 } } });
    const { result, statements } = await read(new BaseService(oneBatch, CatalogProduct));
    expect(rows(result)).toHaveLength(size);
    const last = rows(result).at(-1);
    const id = 999 + size;
    expect(last).toMatchObject({
      id,
      category: { name: `c${id}` },
      reviews: [{ user: { name: `u${id}` } }, { user: { id: 1 } }],
      notes: [{ code: `n${id}` }],
    });
    expect(last?.['tags']).toHaveLength(2);
    // products, categories, reviews, users, links, tags and, on the other database, notes.
    expect(statements).toHaveLength(7);
    // By default a batch has 500 keys: 1000 of a relation take two, 1001 take three.
    expect((await read(products)).statements).toHaveLength(size === 1000 ? 15 : 7);
    const serialised = await counter.during(() => Promise.resolve(JSON.stringify(result)));
    expect(serialised.statements).toEqual([]);
  });

  it('sends one statement for a filter through a relation, and one per page plus its count', async () => {
    const filtered = await counter.during(() => products.list({ oper: { tags: { and: ['name|=|eco'] } } }));
    expect(filtered.statements).toHaveLength(1);
    const paged = await counter.during(() => products.list({ pagination: { page: 1, pageSize: 5 } }));
    expect(paged.statements).toHaveLength(2);
  });
});


describe('maxPageSize', () => {
  it('refuses a longer list after reading one row too many, and never cuts it', async () => {
    const limited = (maxPageSize: number) =>
      new BaseService(createCoreRuntime({ adapter, config: { filtering: { maxPageSize } } }), Tags);
    expect(rows(await limited(5).list())).toHaveLength(5);
    const { result, statements } = await counter.during(() => limited(4).list().catch((error: unknown) => error));
    expect(result).toMatchObject({ status: 400 });
    expect(statements).toHaveLength(1);
    await expect(limited(4).list({ pagination: { pageSize: 5 } })).rejects.toMatchObject({ status: 400 });
    expect(rows(await limited(4).list({ pagination: { pageSize: 4 } }))).toHaveLength(4);
  });
});

describe('identity map', () => {
  it('is never shared between requests, nor with the application', async () => {
    const plain = new BaseService(runtime, Tags);
    await plain.show(1, {});
    await main.em.fork().nativeUpdate(Tags, { id: 1 }, { name: 'changed elsewhere' });
    expect(await plain.show(1, {})).toMatchObject({ name: 'changed elsewhere' });
    await plain.update(2, { name: 'mine' });
    expect(main.em.getUnitOfWork(false).getIdentityMap().values()).toHaveLength(0);
  });

  it('keeps concurrent writes apart', async () => {
    const names = Array.from({ length: 20 }, (_, index) => `parallel ${index}`);
    await Promise.all(names.map((name) => tags.create({ name })));
    const found = rows(await tags.list({ oper: ['name|like|parallel%'] })).map((row) => row['name']);
    expect(new Set(found)).toEqual(new Set(names));
  });
});

describe('transactions', () => {
  it('runs afterCommit once, after the outermost commit', async () => {
    const seen: string[] = [];
    const visible = async () => rows(await tags.list({ attr: { name: 'outer' } })).length;
    await adapter.transactions.run('main', async (tx) => {
      tx.afterCommit(async () => void seen.push(`callback ${await visible()}`));
      await adapter.transactions.run('main', async (inner) => {
        inner.afterCommit(() => void seen.push('inner callback'));
        await tags.create({ name: 'outer' });
      });
      seen.push(`end of work`);
    });
    expect(seen).toEqual(['end of work', 'callback 1', 'inner callback']);
  });

  it('rolls everything back and runs no callback when the work fails', async () => {
    const seen: string[] = [];
    const work = adapter.transactions.run('main', async (tx) => {
      tx.afterCommit(() => void seen.push('callback'));
      await tags.create({ name: 'lost' });
      throw new Error('later failure');
    });
    await expect(work).rejects.toThrow('later failure');
    expect(seen).toEqual([]);
    expect(rows(await tags.list({ attr: { name: 'lost' } }))).toEqual([]);
  });

  it('commits each connection on its own and refuses the wrong one', async () => {
    const notes = new BaseService(runtime, AuditNotes);
    const work = adapter.transactions.run('main', async () => {
      await notes.create({ code: 'kept', message: 'm' });
      throw new Error('main fails');
    });
    await expect(work).rejects.toThrow('main fails');
    expect(rows(await notes.list({ attr: { code: 'kept' } }))).toHaveLength(1);
    const model = adapter.metadata.describe(AuditNotes);
    await expect(
      adapter.transactions.run('main', (tx) => adapter.writes.insert(model, { code: 'x', message: 'm' }, tx)),
    ).rejects.toThrow("cannot be used on 'aux'");
  });

  it('refuses to open a second transaction inside one of the application', async () => {
    const inside = main.em.fork().transactional(() => tags.create({ name: 'x' }));
    await expect(inside).rejects.toThrow('transactions.run()');
  });
});

describe('fields by role', () => {
  const as = (...roles: string[]): RequestContext => {
    const { internal: _internal, ...context } = SYSTEM_CONTEXT;
    return { ...context, user: { id: 1, roles } };
  };
  const stored = async () => (await adapter.reads.find({
    model: adapter.metadata.describe(Products),
    columns: ['id', 'name', 'price', 'stock'].map((column) => ({ column, as: column })),
    where: { kind: 'keys', column: 'id', values: [1, 2] },
    order: [{ kind: 'column', column: 'id', direction: 'asc' }],
  })) as { name: string; price: string; stock: number }[];

  // Products declares fieldsByRole, and neither the runtime nor the service sets a mode.
  it('protect a model that declares them, without any mode', async () => {
    const [one, two] = await stored();
    const service = new BaseService(runtime, Products);
    await service.update(1, { name: 'by nobody', price: '0.01', stock: 1 }, as());
    await service.updateMany([{ id: 2, name: 'by an editor', price: '0.01', stock: 7 }], as('Editor'));
    expect(await stored()).toMatchObject([
      { name: 'by nobody', price: one?.price, stock: one?.stock },
      { name: 'by an editor', price: two?.price, stock: 7 },
    ]);
  });

  it('are only disabled by an explicit off', async () => {
    await new BaseService(runtime, Products, { fieldWriteMode: 'off' }).update(1, { price: '0.01' }, as());
    expect((await stored())[0]?.price).toBe('0.01');
  });
});

describe('two contexts', () => {
  it('filters by a relation of the other database', async () => {
    const page = await products.list({ oper: { notes: { and: ['severity|>=|3'] } }, orderby: [{ id: 'asc' }] });
    expect(rows(page).map((row) => row['id'])).toEqual([1, 3]);
  });

  it('describes each entity with its own connection', () => {
    expect(adapter.metadata.describe(Products).connection).toBe('main');
    expect(adapter.metadata.describe(AuditNotes).connection).toBe('aux');
  });
});
