import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  authorizeFields,
  parseRelation,
  readParams,
  resolveBulkIds,
  toBoolean,
} from '@charlietyn/nest-rest-generic-mikroorm';

const read = (query: Record<string, unknown>) => readParams(query, undefined, DEFAULT_CONFIG);

describe('request parameters', () => {
  it('merges legacy eq into attr', () => {
    expect(read({ eq: { active: true } }).attr).toEqual({ active: true });
  });

  it('resolves the ids of a bulk body', () => {
    expect(resolveBulkIds({ ids: [1, 2] }, [])).toEqual([1, 2]);
  });

  it('reads booleans from their string form', () => {
    expect(['true', '1', 'on'].map(toBoolean)).toEqual([true, true, true]);
    expect(['false', '0', 'off'].map(toBoolean)).toEqual([false, false, false]);
  });

  it('leaves unknown values undefined instead of guessing', () => {
    expect(toBoolean('maybe')).toBeUndefined();
    expect(toBoolean(undefined)).toBeUndefined();
  });

  it('defaults absent flags without inventing values', () => {
    const params = read({});
    expect(params.soft_delete).toBeNull();
    expect(params._nested).toBe(false);
  });

  // Version 1 let the client choose the cache; the contract keeps it on the server.
  it('does not let the client choose the cache', () => {
    expect(read({ cache: 'false', cache_ttl: '90' })).not.toHaveProperty('cache');
  });

  it('keeps a hierarchy configuration intact', () => {
    expect(read({ hierarchy: { max_depth: 3 } }).hierarchy).toEqual({ max_depth: 3 });
  });
});

describe('relations and fields', () => {
  it('supports relation field sets', () => {
    expect(parseRelation('category:id,name')).toMatchObject({ path: 'category', fields: ['id', 'name'] });
  });

  it('strips or refuses denied fields', () => {
    expect(authorizeFields({ name: 'n', secret: 'x' }, ['secret'], 'silent')).toEqual({ name: 'n' });
    expect(() => authorizeFields({ name: 'n', secret: 'x' }, ['secret'], 'strict')).toThrow();
  });
});
