import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// Real Node processes over dist/, resolved by the package's own `exports`. `npm test` builds it first.
const NAME = '@charlietyn/nest-rest-generic-mikroorm';
const node = (type: 'commonjs' | 'module', code: string): unknown =>
  JSON.parse(execFileSync(process.execPath, [`--input-type=${type}`, '--eval', code], { encoding: 'utf8' }));

// Creates a real runtime, so that what the package loads lazily is loaded too.
const USE = `
  const orm = MikroORM.init({ driver: SqliteDriver, dbName: ':memory:', forceUtcTimezone: true, entities: [new EntitySchema({
    name: 'Tag', properties: { id: { type: 'integer', primary: true, autoincrement: true }, name: { type: 'string' } } })] });
  orm.then(async (orm) => {
    await orm.em.getConnection().execute('create table tag (id integer primary key, name text)');
    const tags = new lib.BaseService(lib.createCoreRuntime({ adapter: new lib.MikroOrmAdapter({ default: orm }) }), 'Tag');
    await tags.create({ name: 'a' });
    console.log(JSON.stringify({ path, names: Object.keys(lib).sort(), page: await tags.list() }));
    await orm.close();
  });`;

describe('the two builds', () => {
  it('load, work and export the same', () => {
    const required = node(
      'commonjs',
      `const lib = require('${NAME}'); const path = require.resolve('${NAME}');
       const { MikroORM, EntitySchema } = require('@mikro-orm/core'); const { SqliteDriver } = require('@mikro-orm/sqlite'); ${USE}`,
    ) as { path: string; names: string[]; page: unknown };
    const imported = node(
      'module',
      `import * as lib from '${NAME}'; const path = import.meta.resolve('${NAME}');
       import { MikroORM, EntitySchema } from '@mikro-orm/core'; import { SqliteDriver } from '@mikro-orm/sqlite'; ${USE}`,
    ) as typeof required;
    expect(required.path.replaceAll('\\', '/')).toContain('/dist/cjs/');
    expect(imported.path).toContain('/dist/esm/');
    expect(required.names).toEqual(imported.names);
    expect(required.names).toEqual(expect.arrayContaining(['BaseService', 'RestController', 'GenericRestModule', 'RestExceptionFilter']));
    for (const { page } of [required, imported]) expect(page).toMatchObject({ data: [{ id: 1, name: 'a' }] });
  });
});
