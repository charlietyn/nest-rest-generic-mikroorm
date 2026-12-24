import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MikroORM } from '@mikro-orm/sqlite';
import { ArrayType, EntitySchema } from '@mikro-orm/core';
import {
  BaseService,
  MikroOrmAdapter,
  createCoreRuntime,
  registerRestEntity,
} from '@charlietyn/nest-rest-generic-mikroorm';
import type { CoreRuntime } from '@charlietyn/nest-rest-generic-mikroorm';

// The tests of version 1, on the API of version 2: a service takes the runtime instead of an entity manager,
// `list_all` is `list`, and names are the columns of the database.

interface Item {
  id: number;
  name: string;
  secret?: string | null;
  labels?: string[] | null;
  deletedAt?: Date | null;
}
const Item = new EntitySchema<Item>({
  name: 'Item',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    name: { type: 'string' },
    secret: { type: 'string', nullable: true },
    labels: { type: ArrayType, nullable: true },
    deletedAt: { type: 'datetime', nullable: true },
  },
});
registerRestEntity<Item>(Item, {
  model: 'Item',
  primaryKey: 'id',
  allowedFields: ['id', 'name', 'labels', 'deletedAt'],
  hiddenFields: ['secret'],
  softDeleteField: 'deletedAt',
});

interface TreeNode {
  id: number;
  name: string;
  parent?: TreeNode | null;
}
const Node: EntitySchema<TreeNode> = new EntitySchema<TreeNode>({
  name: 'Node',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    name: { type: 'string' },
    parent: { kind: 'm:1', entity: () => Node, nullable: true },
  },
});
registerRestEntity<TreeNode>(Node, { model: 'Node', relations: ['parent'], hierarchyParentField: 'parent' });

type Page = { data: Record<string, unknown>[]; next_cursor: string | null; per_page: number };

describe('BaseService on SQLite', () => {
  let orm: MikroORM;
  let runtime: CoreRuntime;
  let service: BaseService;
  const list = async (params: Parameters<BaseService['list']>[0] = {}, target = service) =>
    (await target.list(params)) as unknown as Page;

  beforeAll(async () => {
    orm = await MikroORM.init({ entities: [Item, Node], dbName: ':memory:', forceUtcTimezone: true });
    await orm.schema.create();
    runtime = createCoreRuntime({ adapter: new MikroOrmAdapter({ default: orm }) });
    service = new BaseService(runtime, Item);
  });
  afterAll(() => orm.close(true));

  it('creates, lists, updates, deletes and restores', async () => {
    expect(await service.create({ name: 'A' })).toMatchObject({ success: true });
    const { data } = await list();
    expect(data).toHaveLength(1);
    const id = data[0]?.['id'];
    await service.update(id, { name: 'B' });
    expect(await service.show(id, {})).toMatchObject({ name: 'B' });
    await service.destroy(id);
    expect((await list()).data).toHaveLength(0);
    await service.restore(id);
    expect(await service.show(id, {})).toMatchObject({ name: 'B' });
  });

  it('pages', async () => {
    await service.create({ name: 'B' });
    await service.create({ name: 'C' });
    expect((await list({ pagination: { page: 1, pageSize: 1 } })).per_page).toBe(1);
  });

  it('returns every row exactly once across cursor pages', async () => {
    const seen: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page: Page = await list({ pagination: { infinity: true, pageSize: 2, cursor } });
      seen.push(...page.data.map((row) => row['id']));
      cursor = page.next_cursor;
    } while (cursor && seen.length < 20);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('writes hidden columns but never returns them nor filters by them', async () => {
    await service.create({ name: 'WithSecret', secret: 'classified' });
    expect((await list()).data.every((row) => !('secret' in row))).toBe(true);
    const [row] = await orm.em.fork().find(Item, { name: 'WithSecret' });
    expect(row?.secret).toBe('classified');
    await expect(service.list({ attr: { secret: 'x' } })).rejects.toMatchObject({ status: 400 });
  });

  it('keeps a list in an array column and refuses it in a text one', async () => {
    await service.create({ name: 'listed', labels: ['a', 'b'] });
    expect((await list({ attr: { name: 'listed' } })).data).toMatchObject([{ labels: ['a', 'b'] }]);
    await expect(service.create({ name: ['a'] })).rejects.toThrow('Invalid value');
  });

  it('nests children under their parent', async () => {
    const nodes = new BaseService(runtime, Node);
    await nodes.create({ name: 'root' });
    await nodes.create({ name: 'child', parent_id: 1 });
    const [root] = (await list({ hierarchy: true }, nodes)).data;
    expect(root).toMatchObject({ name: 'root', children: [{ name: 'child' }] });
  });

  it('limits the number of conditions', async () => {
    const and = Array.from({ length: 200 }, (_, index) => `name|=|v${index}`);
    await expect(service.list({ oper: { and } })).rejects.toMatchObject({ status: 400 });
  });
});
