import type { Dictionary, EntityProperty } from '@mikro-orm/core';
import { InvalidColumnValueError } from '../core/column-values.js';
import { detectDriverError } from '../core/database-errors.js';
import type { Dialect, DriverError } from '../core/ports.js';
import type { MappedEntity } from './metadata.js';

const NOT_NULL: Readonly<Record<Dialect, string>> = {
  postgres: '23502',
  mysql: '1048',
  mariadb: '1048',
  mssql: '515',
  sqlite: 'SQLITE_CONSTRAINT_NOTNULL',
  mongodb: '121',
};

const REQUIRED = /^Value for [\w$]+\.([\w$]+) is required|^You must pass a non-null value to the property ([\w$]+) of/;
const WRONG_TYPE = /^Trying to set [^.\s]+\.([\w$.]+) of type /;

/** MikroORM checks required properties, and the types of the values, before the database does; the answer has to be the same. */
class RequiredColumnError extends Error {
  constructor(
    readonly column: string,
    readonly dialect: Dialect,
  ) {
    super(`null value in column "${column}"`);
  }
}

export function asDriverFailure(error: unknown, { meta, columns, context: { dialect } }: MappedEntity): unknown {
  if (!(error instanceof Error)) return error;
  const mistyped = WRONG_TYPE.exec(error.message)?.[1];
  if (mistyped !== undefined) {
    const column = [...columns.values()].find(({ property }) => [property.name, property.embedded?.join('.')].includes(mistyped));
    return new InvalidColumnValueError(column ?? { name: mistyped, type: 'unknown' }, dialect);
  }
  const name = REQUIRED.exec(error.message)?.slice(1).find((group) => group !== undefined);
  const property = name === undefined ? undefined : (meta.properties as Dictionary<EntityProperty>)[name];
  return property?.fieldNames[0] === undefined ? error : new RequiredColumnError(property.fieldNames[0], dialect);
}

/**
 * MikroORM's exceptions copy the fields of the driver's error, but some drivers put the whole statement, with
 * its values, before the message: only what follows it is kept.
 */
export function driverErrorOf(error: unknown): DriverError | null {
  if (error instanceof RequiredColumnError) {
    return { dialect: error.dialect, code: NOT_NULL[error.dialect], message: error.message, column: error.column };
  }
  const found = detectDriverError(error);
  if (!found) return null;
  // Values travel inside the statement, so PostgreSQL sees a NUL as a broken message and not as bad text.
  if (found.dialect === 'postgres' && found.code === '08P01' && /invalid message format/.test(found.message)) {
    return { dialect: 'postgres', code: '22021', message: 'invalid byte sequence for encoding "UTF8": 0x00' };
  }
  const { sqlMessage } = error as { sqlMessage?: unknown };
  if (typeof sqlMessage === 'string') return { ...found, message: sqlMessage };
  const start = /^\s*(insert|update|delete|select|with|set|declare|merge|begin)\b/i.test(found.message)
    ? found.message.lastIndexOf(' - ') + 3
    : 0;
  return { ...found, message: start === 2 ? 'The statement failed.' : found.message.slice(start) };
}
