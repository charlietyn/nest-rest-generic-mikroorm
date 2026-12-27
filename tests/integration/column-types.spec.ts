import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { EntitySchema, MikroORM } from '@mikro-orm/core';
import {
  BaseService,
  MikroOrmAdapter,
  RelationService,
  RestExceptionFilter,
  SYSTEM_CONTEXT,
  createCoreRuntime,
  registerModelOptions,
} from '@charlietyn/nest-rest-generic-mikroorm';
import type { CoreRuntime, Row } from '@charlietyn/nest-rest-generic-mikroorm';
import { DATABASE } from '../contract/support/client.js';
import { createDatabases, ormOptions } from '../contract/support/database.js';

// Columns whose value in JavaScript is not the one JSON carries, and a pivot whose foreign keys are plain values.

class Payable {}
class Label {}
class PayableLabel {}
const PAYABLE = new EntitySchema({
  class: Payable,
  tableName: 'payables',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    total: { type: 'decimal', precision: 30, scale: 2, nullable: true },
    rate: { type: 'decimal', precision: 30, scale: 4, runtimeType: 'number', nullable: true },
    size: { type: 'bigint', nullable: true },
    code: { type: 'string', nullable: true },
    units: { type: 'integer', nullable: true },
    labels: {
      kind: 'm:n', entity: () => Label, pivotEntity: () => PayableLabel, joinColumn: 'payable_id', inverseJoinColumn: 'label_id',
    },
  },
} as never);
const LABEL = new EntitySchema({
  class: Label,
  tableName: 'labels',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    name: { type: 'string' },
    payables: { kind: 'm:n', entity: () => Payable, mappedBy: 'labels' },
  },
} as never);
const PAYABLE_LABEL = new EntitySchema({
  class: PayableLabel,
  tableName: 'payable_labels',
  properties: {
    id: { type: 'integer', primary: true, autoincrement: true },
    payable_id: { type: 'integer' },
    label_id: { type: 'integer' },
    share: { type: 'decimal', precision: 30, scale: 2, nullable: true },
    weight: { type: 'bigint', nullable: true },
    position: { type: 'integer', nullable: true },
  },
} as never);
registerModelOptions(Payable, { relations: ['labels'] });
registerModelOptions(Label, { relations: ['payables'] });

const open = (entities: unknown[]) => MikroORM.init(ormOptions(DATABASE, 'main', { entities: entities as never }));
let orm: Awaited<ReturnType<typeof open>>;
let runtime: CoreRuntime;
let payables: BaseService;
let id: unknown;
const rows = (page: Row): Row[] => page['data'] as Row[];
const show = () => payables.show(id, {});

beforeAll(async () => {
  await createDatabases(DATABASE);
  orm = await open([PAYABLE, LABEL, PAYABLE_LABEL]);
  await (orm as unknown as { schema: { create(): Promise<void> } }).schema.create();
  runtime = createCoreRuntime({ adapter: new MikroOrmAdapter({ main: orm }) });
  payables = new BaseService(runtime, Payable);
});
afterAll(() => orm.close(true));
beforeEach(async () => {
  await payables.create({ total: '1.00', rate: '1', size: '1', code: 'a', units: 1 });
  id = Math.max(...rows(await payables.list()).map((row) => Number(row['id'])));
});

/** What the HTTP layer answers to an error. The filter logs every database error, as Laravel does: not here. */
function statusOf(error: unknown): number {
  let status = 0;
  const response = { status: (code: number) => ((status = code), response), json: () => undefined, send: () => undefined };
  const http = { getResponse: () => response, getRequest: () => ({ method: 'PUT', url: '/' }) };
  const quiet = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  try {
    new RestExceptionFilter({ driverError: (cause) => runtime.adapter.driverError?.(cause) ?? null }).catch(error, {
      switchToHttp: () => http,
    } as never);
  } finally {
    quiet.mockRestore();
  }
  return status;
}

/**
 * The cases a server engine answers and SQLite cannot: it keeps decimals as floating point, has no 32-bit integer,
 * accepts an integer beyond 64 bits as a float, and its driver reads integers as JavaScript numbers.
 * They run with CONTRACT_DATABASE=postgres, mysql or mssql, as CI does.
 */
const EXACT = DATABASE !== 'sqlite';

const WRITES = {
  create: async (values: Row) => {
    await payables.create(values);
    id = Math.max(...rows(await payables.list()).map((row) => Number(row['id'])));
  },
  update: (values: Row) => payables.update(id, values),
  'bulk update': (values: Row) => payables.updateMany([{ id, ...values }]),
} as const;

describe.each(Object.keys(WRITES) as (keyof typeof WRITES)[])('%s', (name) => {
  const write = WRITES[name];

  const stores = async (column: string, value: unknown, stored: string | null) => {
    await write({ [column]: value });
    const found = (await show())[column] as string | number | null;
    expect(found === null ? null : String(found)).toBe(stored);
  };
  it.each([
    ['total', 7, '7.00'],
    ['total', -0.5, '-0.50'],
    ['total', '7.25', '7.25'],
    ['total', 1.5e-7, '0.00'],
    ['total', null, null],
    ['rate', 7, '7.0000'],
    ['rate', '7.25', '7.2500'],
    ['rate', null, null],
    ['size', 7, '7'],
    ['size', -7, '-7'],
    ['size', '7', '7'],
    ['size', null, null],
    ['code', 7, '7'],
    ['units', '7', '7'],
    ['rate', '0.1', '0.1000'],
  ])('stores %s = %s exactly', stores);
  it.runIf(EXACT).each([
    ['total', '9007199254740993000.25', '9007199254740993000.25'],
    ['total', 1e21, '1000000000000000000000.00'],
    ['size', '9007199254740993', '9007199254740993'],
    ['size', '-9223372036854775808', '-9223372036854775808'],
  ])('stores %s = %s exactly, beyond a double', stores);

  const refuses = async (column: string, value: unknown) => {
    const before = rows(await payables.list());
    const error: unknown = await write({ [column]: value }).then(() => null, (cause: unknown) => cause);
    expect(error).not.toBeNull();
    expect(statusOf(error)).toBe(422);
    expect(rows(await payables.list())).toEqual(before);
  };
  it.each([
    ['total', 'abc'],
    ['total', ''],
    ['total', '1.2.3'],
    ['total', [7]],
    ['total', { a: 1 }],
    ['rate', 'abc'],
    ['size', 'abc'],
    ['size', '1.5'],
    ['size', 1.5],
    ['size', 1e30],
    ['size', [7]],
    ['units', 'abc'],
    ['units', '1.5'],
  ])('answers 422 to %s = %j and writes nothing', refuses);
  it.runIf(EXACT).each([
    ['size', '9223372036854775808'],
    ['units', 1e12],
  ])('answers 422 to %s = %j, out of the column\'s range, and writes nothing', refuses);
});

describe('a pivot entity with plain foreign keys', () => {
  let labels: RelationService;
  let label: unknown;
  const attach = (values: Row) => labels.attach('labels', id as number, { label_id: label, ...values }, 'single', SYSTEM_CONTEXT);
  const linked = async () => rows(await labels.list('labels', id as number, {}, SYSTEM_CONTEXT));

  beforeEach(async () => {
    labels = new RelationService(payables, { labels: { pivotColumns: ['share', 'weight', 'position'] } });
    const service = new BaseService(runtime, Label);
    await service.create({ name: 'x' });
    label = Math.max(...rows(await service.list()).map((row) => Number(row['id'])));
  });

  it('is a relation from both sides', async () => {
    await attach({});
    expect(await linked()).toMatchObject([{ id: label }]);
    expect(await payables.show(id, { relations: ['labels'] })).toMatchObject({ labels: [{ id: label }] });
    const other = new BaseService(runtime, Label);
    expect(await other.show(label, { relations: ['payables'] })).toMatchObject({ payables: [{ id }] });
    expect(rows(await payables.list({ oper: { labels: { and: [`id|=|${String(label)}`] } } }))).toHaveLength(1);
    await labels.detach('labels', id as number, [label], SYSTEM_CONTEXT);
    expect(await linked()).toEqual([]);
  });

  it('converts the values of the link and refuses the wrong ones', async () => {
    // Beyond 2^53 only where the driver reads a bigint exactly: see EXACT.
    const weight = EXACT ? '9007199254740993' : '9007199254740991';
    await attach({ share: 7, weight, position: '3' });
    // MySQL's driver gives a small bigint as a number.
    const pivot = async () => {
      const values = (await linked())[0]?.['pivot'] as Row;
      return { ...values, weight: String(values['weight']) };
    };
    expect(await pivot()).toMatchObject({ share: '7.00', weight, position: 3 });
    await labels.updatePivot('labels', id as number, label, { share: 2.5, weight: 8 }, SYSTEM_CONTEXT);
    expect(await pivot()).toMatchObject({ share: '2.50', weight: '8', position: 3 });
    for (const wrong of [{ share: 'abc' }, { weight: 'abc' }, { weight: 1.5 }, { position: 'abc' }]) {
      const attempts = [() => attach(wrong), () => labels.updatePivot('labels', id as number, label, wrong, SYSTEM_CONTEXT)];
      for (const attempt of attempts) {
        expect(statusOf(await attempt().then(() => null, (cause: unknown) => cause))).toBe(422);
      }
    }
  });

  it('fails at start, naming the relation, when a column is missing', async () => {
    class Broken {}
    class Plain {}
    class Link {}
    const id = { type: 'integer', primary: true };
    const plain = new EntitySchema({ class: Plain, tableName: 'plain', properties: { id } } as never);
    const link = new EntitySchema({ class: Link, tableName: 'link', properties: { id, label_id: { type: 'integer' } } } as never);
    const broken = new EntitySchema({
      class: Broken,
      tableName: 'broken',
      properties: {
        id,
        labels: {
          kind: 'm:n', entity: () => Plain, pivotEntity: () => Link, joinColumn: 'broken_id', inverseJoinColumn: 'label_id',
        },
      },
    } as never);
    const other = await open([broken, link, plain]);
    try {
      expect(() => new MikroOrmAdapter({ main: other })).toThrow(/Broken\.labels: .*broken_id/);
    } finally {
      await other.close(true);
    }
  });
});
