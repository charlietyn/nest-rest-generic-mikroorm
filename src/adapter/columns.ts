import { ReferenceKind, Type, types } from '@mikro-orm/core';
import type { Dictionary, EntityMetadata, EntityProperty } from '@mikro-orm/core';
import { badRequest } from '../core/errors.js';
import type { ColumnDefinition, ColumnType } from '../core/metadata.js';
import type { Row } from '../core/values.js';
import { isRecord, text } from '../core/values.js';
import type { OrmContext } from './contexts.js';

/** A database column and the property that holds it. */
export interface MappedColumn {
  readonly name: string;
  readonly type: ColumnType;
  readonly property: EntityProperty;
  /** Position in a composite foreign key. */
  readonly index: number;
}

const TO_ONE: readonly string[] = [ReferenceKind.MANY_TO_ONE, ReferenceKind.ONE_TO_ONE];

/** Columns the entity stores. Contract names are column names (`created_at`), whatever the property is called. */
export function mapColumns(meta: EntityMetadata): ReadonlyMap<string, MappedColumn> {
  const columns = new Map<string, MappedColumn>();
  for (const property of meta.props) {
    if (property.persist === false || property.formula !== undefined || !property.fieldNames?.length) continue;
    const scalar = property.kind === ReferenceKind.SCALAR || (property.kind === ReferenceKind.EMBEDDED && property.object === true);
    const reference = TO_ONE.includes(property.kind) && property.owner !== false && !property.mappedBy;
    if (!scalar && !reference) continue;
    property.fieldNames.forEach((name, index) => {
      // A foreign key may be mapped twice, as a value and as a relation: the value is simpler to write.
      if (columns.has(name) && !scalar) return;
      columns.set(name, { name, type: columnType(property, index), property, index });
    });
  }
  return columns;
}

function columnType(property: EntityProperty, index: number): ColumnType {
  const declared = (property.columnTypes?.[index] ?? property.type ?? '').toLowerCase();
  if (property.runtimeType === 'boolean') return 'boolean';
  if (property.runtimeType === 'Buffer') return 'binary';
  if (property.kind === ReferenceKind.EMBEDDED || /^jsonb?\b/.test(declared) || property.type === 'json') return 'json';
  if (/^date$/.test(declared)) return 'date';
  if (property.runtimeType === 'Date' || /^(timestamp|datetime|smalldatetime)/.test(declared)) return 'datetime';
  if (/^(uuid|uniqueidentifier)/.test(declared) || property.type === 'uuid') return 'uuid';
  if (/^bool|^bit\b|^tinyint\(1\)/.test(declared)) return 'boolean';
  if (/^(tiny|small|medium|big)?(int|serial)/.test(declared)) return 'integer';
  if (/^(numeric|decimal|real|double|float|money)/.test(declared)) return 'decimal';
  if (/char|text|clob|^enum/.test(declared) || property.enum) return 'string';
  return 'unknown';
}

export function definitionOf({ name, type, property }: MappedColumn, managed: ReadonlySet<string>): ColumnDefinition {
  const filled =
    property.autoincrement === true ||
    property.generated !== undefined ||
    property.version === true ||
    (property.primary === true && (property.defaultRaw !== undefined || property.onCreate !== undefined));
  return {
    name,
    type,
    ...(property.nullable ? { nullable: true } : {}),
    ...(filled || managed.has(name) ? { generated: true } : {}),
  };
}

/** Dates the ORM fills by itself. */
export function timestampsOf(columns: ReadonlyMap<string, MappedColumn>): string[] {
  return [...columns.values()]
    .filter(({ type, property }) => type === 'datetime' && (property.onCreate ?? property.onUpdate) !== undefined)
    .map(({ name }) => name);
}

/** Values by column, as entity data. */
export function toEntityData(columns: ReadonlyMap<string, MappedColumn>, values: Row, meta: EntityMetadata): Dictionary {
  const data: Dictionary = {};
  for (const [name, value] of Object.entries(values)) {
    const column = columns.get(name);
    if (!column) throw new Error(`${meta.className} has no column '${name}'.`);
    const { property, index } = column;
    const converted = toProperty(column, value);
    if (property.embedded) assignEmbedded(data, property, converted, meta);
    else if (property.fieldNames.length === 1) data[property.name] = converted;
    else {
      const key = (data[property.name] ??= []) as unknown[];
      key[index] = converted;
    }
  }
  return data;
}

function assignEmbedded(data: Dictionary, property: EntityProperty, value: unknown, meta: EntityMetadata): void {
  const [parentName, name] = property.embedded ?? ['', ''];
  const parent = (meta.properties as Dictionary<EntityProperty>)[parentName];
  if (parent?.embedded) throw new Error(`${meta.className}.${parentName}: nested embeddables cannot be written.`);
  const holder = (data[parentName] ??= {}) as Dictionary;
  holder[name] = value;
}

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?\s*(?:Z|[+-]\d{2}:?\d{2})?$/i;

/** A request value as the property expects it. What cannot be converted is left for the database to refuse. */
function toProperty({ type, property }: MappedColumn, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  switch (type) {
    case 'boolean':
      // PHP's cast, which is what Laravel stores.
      return typeof value === 'string' ? value !== '' && value !== '0' : Boolean(value);
    case 'date':
      return value instanceof Date ? value.toISOString().slice(0, 10) : text(value).slice(0, 10);
    case 'datetime':
      return property.runtimeType === 'Date' ? toDate(value) : value;
    case 'integer':
      // As text, the server refuses a fraction; as a number, it would round it silently.
      return typeof value === 'number' && !Number.isInteger(value) ? String(value) : value;
    case 'string':
    case 'uuid':
      return isRecord(value) || Array.isArray(value) || property.customType?.constructor.name === 'ArrayType'
        ? value
        : text(value);
    default:
      return value;
  }
}

/** Never the time zone of the server. An offset is ignored: Laravel stores the time as it was written. */
function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  const match = DATE_TIME.exec(text(value).trim());
  const date = match ? new Date(`${match[1]}T${match[2] ?? '00:00'}Z`) : new Date(NaN);
  if (Number.isNaN(date.getTime())) throw badRequest('Invalid date.');
  return date;
}

type Reader = (value: unknown) => unknown;

/** Types whose stored value is already what the core expects. */
const PLAIN = new Set<ColumnType>(['string', 'integer', 'decimal', 'boolean', 'date', 'datetime', 'uuid', 'binary']);

/**
 * How a raw driver value of a column is read. Drivers disagree about booleans, decimals, dates and
 * JSON; after this they do not. `undefined` when there is nothing to do.
 */
export function readerOf({ type, property, index }: MappedColumn, { platform }: OrmContext): Reader | undefined {
  const custom = customTypeOf(property, index);
  if (type === 'json') {
    return platform.convertsJsonAutomatically()
      ? undefined
      : (value) => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);
  }
  if (custom && (!PLAIN.has(type) || !NATIVE_READS.has(methodOf(custom, 'convertToJSValue')))) {
    return (value) => (value === null ? null : custom.convertToJSValue(value, platform as never));
  }
  switch (type) {
    case 'boolean':
      return (value) => (typeof value === 'number' ? value !== 0 : value);
    case 'decimal': {
      const { scale } = property;
      return scale === undefined ? undefined : (value) => (typeof value === 'number' ? value.toFixed(scale) : value);
    }
    case 'date':
      return (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value);
    case 'datetime':
      // SQLite stores milliseconds.
      return (value) => (typeof value === 'number' ? new Date(value) : value);
    default:
      return undefined;
  }
}

function customTypeOf(property: EntityProperty, index: number): Type<unknown> | undefined {
  return (property.customType ?? property.customTypes?.[index]) as Type<unknown> | undefined;
}

/** Conversions of the ORM's own types. Any other was written by the application (encryption, value objects). */
const NATIVE = [Type, ...Object.values(types)].map((type) => type.prototype as Type<unknown>);
const NATIVE_READS = new Set(NATIVE.map((type) => methodOf(type, 'convertToJSValue')));
const NATIVE_WRITES = new Set(NATIVE.map((type) => methodOf(type, 'convertToDatabaseValue')));

/** Only to compare which implementation a type has. */
function methodOf(type: Type<unknown>, name: 'convertToJSValue' | 'convertToDatabaseValue'): unknown {
  return (type as unknown as Record<string, unknown>)[name];
}

/** Whether a filter value must go through the application's own type first. */
export function writerOf({ property, index }: MappedColumn, { platform }: OrmContext): Reader | undefined {
  const custom = customTypeOf(property, index);
  return custom && !NATIVE_WRITES.has(methodOf(custom, 'convertToDatabaseValue'))
    ? (value) => custom.convertToDatabaseValue(value, platform as never)
    : undefined;
}
