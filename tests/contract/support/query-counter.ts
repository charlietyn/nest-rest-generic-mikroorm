import { createRequire } from 'node:module';
import type { Database } from './database.js';

type Send = (this: unknown, ...args: unknown[]) => unknown;

const DRIVERS: Readonly<Record<Database, { orm: string; module: string; method: string }>> = {
  sqlite: { orm: '@mikro-orm/sqlite', module: 'better-sqlite3', method: 'prepare' },
  postgres: { orm: '@mikro-orm/postgresql', module: 'pg', method: 'query' },
  mysql: { orm: '@mikro-orm/mysql', module: 'mysql2', method: 'query' },
  mssql: { orm: '@mikro-orm/mssql', module: 'tedious', method: 'makeRequest' },
};

/** Counts what the driver itself sends, below the ORM. Transaction control is counted apart. */
export class QueryCounter {
  private sent: string[] = [];

  constructor(database: Database) {
    const { orm, module, method } = DRIVERS[database];
    const require = createRequire(createRequire(import.meta.url).resolve(orm));
    // better-sqlite3 exports its Database class itself.
    const driver = require(module) as { prototype?: object; Client?: { prototype: object }; Connection?: { prototype: object } };
    const prototype = (driver.Client ?? driver.Connection ?? driver).prototype as Record<string, Send> | undefined;
    const original = prototype?.[method];
    if (!prototype || !original) throw new Error(`Cannot observe ${module}.`);
    const record = (statement: unknown): void => void this.sent.push(textOf(statement));
    prototype[method] = function (this: unknown, ...args: unknown[]) {
      record(args[0]);
      return original.apply(this, args);
    };
  }

  async during<T>(work: () => Promise<T>): Promise<{ result: T; statements: string[] }> {
    this.sent = [];
    const result = await work();
    return { result, statements: this.sent.filter((sql) => !/^\s*(begin|commit|rollback|start transaction|set )/i.test(sql)) };
  }
}

function textOf(statement: unknown): string {
  if (typeof statement === 'string') return statement;
  const { text, sql, sqlTextOrProcedure } = statement as Record<string, string | undefined>;
  return text ?? sql ?? sqlTextOrProcedure ?? '';
}
