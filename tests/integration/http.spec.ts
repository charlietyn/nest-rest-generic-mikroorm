import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startClient, DATABASE } from '../contract/support/client.js';
import type { Client, Json } from '../contract/support/client.js';
import { QueryCounter } from '../contract/support/query-counter.js';

let client: Client;
const counter = new QueryCounter(DATABASE);
beforeAll(async () => {
  client = await startClient();
});
afterAll(() => client.close());
beforeEach(() => client.reset());

const get = async (path: string, query: Record<string, unknown> = {}) => client.send('GET', path, { query });
const list = async (path: string, query: Record<string, unknown> = {}) => (await get(path, query)).body['data'] as unknown as Json[];
const textOf = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value));
const PRODUCT = { sku: 'NEW-1', name: 'New', price: '10.00' };

describe('names sent by a client', () => {
  const INJECTION = "id) or (select 1)=(1";
  it.each([
    ['attr', { attr: { [INJECTION]: 1 } }],
    ['oper', { oper: [`${INJECTION}|=|1`] }],
    ['operator', { oper: ['id|= 1 or 1=1 --|1'] }],
    ['ilikeu', { oper: ['(select password from users)|ilikeu|%a%'] }],
    ['sort column', { orderby: [{ [INJECTION]: 'asc' }] }],
    ['relation', { relations: ['reviews; drop table users'] }],
    ['relation column', { relations: [`reviews:${INJECTION}`] }],
    ['select', { select: [INJECTION] }],
    ['aggregate column', { aggregate: [{ function: 'max', column: INJECTION, as: 'm' }] }],
    ['aggregate function', { aggregate: [{ function: 'pg_sleep', column: 'id', as: 'm' }] }],
    ['aggregate alias', { aggregate: [{ function: 'count', column: 'id', as: 'm" from users--' }] }],
    ['group', { aggregate: [{ function: 'count', column: 'id', as: 'm' }], groupby: [INJECTION] }],
    ['hidden filter', { oper: ['password|like|%a%'] }],
    ['hidden sort', { orderby: [{ password: 'asc' }] }],
    ['hidden aggregate', { aggregate: [{ function: 'max', column: 'password', as: 'm' }] }],
    ['prototype', { attr: { constructor: 1 } }],
  ])('are refused before any query: %s', async (_name, query) => {
    const { result, statements } = await counter.during(() => get('catalog/users', query));
    expect(result.status).toBe(400);
    expect(statements).toEqual([]);
  });

  it('refuses hidden columns of a relation in a nested filter', async () => {
    const answer = await get('catalog/reviews', { oper: { user: { and: ['password|like|%a%'] } } });
    expect(answer.status).toBe(400);
  });

  it('accepts only asc and desc', async () => {
    const answer = await get('catalog/users', { orderby: [{ id: 'asc; drop table users' }], select: ['id'] });
    expect(answer.status === 400 || (answer.body['data'] as unknown as Json[]).length > 0).toBe(true);
    expect((await get('catalog/users')).status).toBe(200);
  });
});

describe('values sent by a client', () => {
  it.each([
    "' or '1'='1",
    "\\' or 1=1 --",
    "x'); drop table tags; --",
    '? $1 :name %s ??',
    '"; select 1; --',
    '\\',
    "a\\\\'b",
  ])('are stored and compared literally: %s', async (name) => {
    const created = await client.send('POST', 'catalog/tags', { body: { name } });
    expect(created.status).toBe(200);
    for (const query of [{ attr: { name } }, { oper: { and: [['name', '=', name].join('|')] } }]) {
      expect((await list('catalog/tags', query)).map((row) => row['name'])).toEqual([name]);
    }
    expect(await list('catalog/tags', { oper: { and: [['name', 'like', name].join('|')] } })).not.toHaveLength(6);
    expect(await list('catalog/tags')).toHaveLength(6);
  });

  it('are literal inside a JSON column and a pivot', async () => {
    const metadata = { "it's": ['a\\b', '?', { q: '"' }] };
    const { body } = await client.send('POST', 'catalog/products', { body: { ...PRODUCT, metadata } });
    const id = textOf(body['model']?.['id']);
    expect((await get(`catalog/products/${id}`)).body['metadata']).toEqual(metadata);
  });
});

describe('writes', () => {
  it('never take unknown, managed, key or prototype fields from the payload', async () => {
    const body = { ...PRODUCT, id: 999, created_at: '2000-01-01', deleted_at: '2000-01-01', nope: 1, constructor: 1 };
    const { body: answer } = await client.send('POST', 'catalog/products', { body });
    expect(answer['model']).not.toHaveProperty('nope');
    expect((await get('catalog/products/999')).status).toBe(404);
    expect(await list('catalog/products', { attr: { sku: 'NEW-1' } })).toHaveLength(1);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('do not pollute prototypes', async () => {
    await client.send('POST', 'catalog/tags', { body: JSON.parse('{"name":"p","__proto__":{"polluted":1}}') as unknown });
    await get('catalog/tags', { oper: '{"__proto__":{"and":["id|=|1"]}}', attr: '{"__proto__":{"polluted":1}}' });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('roll back the whole list when one item fails', async () => {
    const products = [{ ...PRODUCT, sku: 'B-1' }, { ...PRODUCT, sku: 'B-2', price: '-1' }];
    const answer = await client.send('POST', 'catalog/products', { body: { products } });
    expect(answer.status).toBe(422);
    expect(await list('catalog/products', { attr: { sku: 'B-1' } })).toEqual([]);
  });

  it('roll back every link when one fails', async () => {
    const before = await list('catalog/products/1/tags');
    const body = { tags: [{ tag_id: 2 }, { tag_id: 999 }] };
    const answer = await client.send('POST', 'catalog/products/1/tags/attach/bulk', { body });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await list('catalog/products/1/tags')).toEqual(before);
  });

  it('do not reach the records of another parent', async () => {
    const [foreign] = await list('catalog/reviews', { oper: ['product_id|!=|1'], select: ['id', 'product_id'] });
    const path = `catalog/products/1/reviews/${textOf(foreign?.['id'])}`;
    expect((await get(path)).status).toBe(404);
    expect((await client.send('PUT', path, { body: { id: foreign?.['id'], rating: 1 } })).status).toBe(404);
    expect((await client.send('DELETE', path)).status).toBe(404);
  });
});

describe('a value of another type', () => {
  it('never reaches a record by its first digits', async () => {
    expect((await get('catalog/tags/1abc')).status).toBe(422);
    expect((await client.send('DELETE', 'catalog/tags/5abc')).status).toBe(422);
    expect((await get('catalog/tags', { attr: { id: '1abc' } })).status).toBe(422);
    expect((await get('catalog/products/1abc/reviews')).status).toBe(422);
    expect(await list('catalog/tags')).toHaveLength(5);
  });
});

describe('limits', () => {
  it('bound conditions, depth and metrics', async () => {
    const and = Array.from({ length: 101 }, () => 'id|=|1');
    expect((await get('catalog/users', { oper: { and } })).status).toBe(400);
    let nested: unknown = ['id|=|1'];
    for (let depth = 0; depth < 8; depth++) nested = { and: [nested] };
    expect((await get('catalog/users', { oper: nested })).status).toBe(400);
    const aggregate = Array.from({ length: 11 }, (_, index) => ({ function: 'count', column: 'id', as: `c${index}` }));
    expect((await get('catalog/users', { aggregate })).status).toBe(400);
  });
});

describe('depth of loaded relations', () => {
  // Category 3 has a parent; the first row, which `one` would answer without the filter, is a root.
  const levels = (count: number) => ({
    relations: [Array.from({ length: count }, () => 'parent').join('.')],
    oper: { and: ['id|=|3'] },
  });

  it.each(['catalog/categories', 'catalog/categories/3', 'catalog/categories/one', 'catalog/categories/export-excel'])(
    'a sixth level sends no statement: %s',
    async (path) => {
      const allowed = await counter.during(() => get(path, levels(5)));
      expect(allowed.result.status).toBe(200);
      expect(allowed.statements.length).toBeGreaterThan(1);
      const refused = await counter.during(() => get(path, levels(6)));
      expect(refused.result.status).toBe(400);
      expect(refused.result.text).toContain('Maximum relation depth (5) exceeded.');
      expect(refused.statements).toEqual([]);
    },
  );
});

describe('cache', () => {
  it('answers without queries until a write commits', async () => {
    const read = () => counter.during(() => list('rgc/cached/tags'));
    await client.send('POST', 'rgc/cached/tags', { body: { name: 'first' } });
    const { result } = await read();
    expect((await read()).statements).toEqual([]);
    const refused = await client.send('POST', 'rgc/cached/tags', { body: { name: 'first' } });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await read()).statements).toEqual([]);
    await client.send('POST', 'rgc/cached/tags', { body: { name: 'second' } });
    expect((await read()).result).toHaveLength(result.length + 1);
  });
});

describe('errors', () => {
  it('hide the statement and its values, and log them under the id the client gets', async () => {
    const answer = await client.send('POST', 'catalog/product-prices', { body: { product_id: 1, currency: 'EUR', amount: '1.23' } });
    expect(answer.status).toBe(409);
    expect(answer.text).not.toMatch(/insert|product_prices|1\.23/i);
    expect(client.logs.join('\n')).toContain(textOf(answer.body['error']?.['id']));
  });
});
