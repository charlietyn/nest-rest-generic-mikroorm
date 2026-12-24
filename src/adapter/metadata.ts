import { EntitySchema, ReferenceKind } from '@mikro-orm/core';
import type { EntityMetadata, EntityProperty } from '@mikro-orm/core';
import { CoreConfigurationError } from '../core/errors.js';
import type { ModelDefinition, ModelRef, PivotDefinition } from '../core/metadata.js';
import { defineModel, getModelOptions } from '../core/model-options.js';
import type { ModelOptions, ModelSource } from '../core/model-options.js';
import type { MetadataPort } from '../core/ports.js';
import { definitionOf, mapColumns, timestampsOf } from './columns.js';
import type { MappedColumn } from './columns.js';
import type { ContextRegistry, OrmContext } from './contexts.js';
import { whitelistOf } from '../model/rest-entity.js';
import { pivotOptionsOf } from './pivot-options.js';

/** An entity as the adapter addresses it: its context, its ORM metadata and its columns. */
export interface MappedEntity {
  readonly context: OrmContext;
  readonly meta: EntityMetadata;
  readonly columns: ReadonlyMap<string, MappedColumn>;
}

type SourceRelation = ModelSource['relations'][string];

/** Model definitions built from MikroORM's metadata storage, once per entity. */
export class EntityCatalog implements MetadataPort {
  private readonly definitions = new Map<object, ModelDefinition>();
  private readonly entities = new WeakMap<ModelDefinition, MappedEntity>();
  private readonly mapped = new WeakMap<EntityMetadata, MappedEntity>();
  private readonly pivots = new WeakMap<PivotDefinition, MappedEntity>();

  constructor(private readonly contexts: ContextRegistry) {}

  /** Refuses at start a many-to-many relation that could never be served. */
  assertPivots(): void {
    for (const context of this.contexts.all) {
      for (const meta of entitiesOf(context)) {
        for (const property of meta.relations) {
          if (property.kind === ReferenceKind.MANY_TO_MANY) relationOf(meta.class as object, meta, property, context);
        }
      }
    }
  }

  readonly describe = (ref: ModelRef): ModelDefinition => {
    const key = classOf(ref) ?? this.findNamed(ref);
    const known = this.definitions.get(key);
    if (known) return known;
    const options = this.optionsOf(ref, key);
    const entity = this.locate(key, options.connection);
    const resolved = columnOptions(options, entity);
    const whitelist = whitelistOf([ref, key, ...schemasOf(key)]);
    const definition = defineModel(
      sourceOf(key, entity),
      this.describe,
      whitelist ? restrict(resolved, entity, whitelist) : resolved,
    );
    this.definitions.set(key, definition);
    this.entities.set(definition, entity);
    return definition;
  };

  entityOf(model: ModelDefinition): MappedEntity {
    const entity = this.entities.get(model) ?? this.entities.get(this.describe(model.ref));
    if (!entity) throw new CoreConfigurationError(`Model ${model.name} is not an entity of this adapter.`);
    return entity;
  }

  /** The pivot's own entity: MikroORM creates one when the application maps none. */
  pivotOf(pivot: PivotDefinition): MappedEntity {
    const known = this.pivots.get(pivot);
    if (known) return known;
    const context = this.contexts.get(pivot.connection);
    const target = pivot.ref === undefined ? undefined : classOf(pivot.ref);
    const meta = entitiesOf(context).find((candidate) =>
      target
        ? candidate.class === target
        : candidate.tableName === pivot.table && (pivot.schema === undefined || candidate.schema === pivot.schema),
    );
    if (!meta) throw new CoreConfigurationError(`Pivot '${pivot.table}' is not mapped on connection '${pivot.connection}'.`);
    const entity = this.map(context, meta);
    for (const name of [pivot.parentKey, pivot.relatedKey, ...pivot.columns, ...Object.keys(pivot.constraints ?? {})]) {
      if (!entity.columns.has(name)) throw new CoreConfigurationError(`Pivot '${pivot.table}' has no column '${name}'.`);
    }
    this.pivots.set(pivot, entity);
    return entity;
  }

  private map(context: OrmContext, meta: EntityMetadata): MappedEntity {
    const entity = this.mapped.get(meta) ?? { context, meta, columns: mapColumns(meta) };
    this.mapped.set(meta, entity);
    return entity;
  }

  private findNamed(ref: ModelRef): object {
    const matches = this.contexts.all.flatMap((context) =>
      entitiesOf(context).filter((meta) => meta.className === ref || (typeof ref === 'object' && metaOf(ref) === meta)),
    );
    const classes = [...new Set(matches.map((meta) => meta.class as object))];
    if (classes.length === 1 && classes[0]) return classes[0];
    const name = typeof ref === 'string' ? ref : 'object';
    throw new CoreConfigurationError(`${classes.length ? 'Several entities are' : 'No entity is'} registered as '${name}'.`);
  }

  /** Options may be attached to the class or to the schema that defines it. */
  private optionsOf(ref: ModelRef, key: object): ModelOptions {
    const own = getModelOptions(key);
    const attached = [ref, ...schemasOf(key)].find((candidate) => candidate !== key && hasOptions(candidate));
    return attached === undefined ? own : { ...getModelOptions(attached), ...own };
  }

  private locate(key: object, connection: string | undefined): MappedEntity {
    const contexts = connection === undefined ? this.contexts.all : [this.contexts.get(connection)];
    const found = contexts.flatMap((context) =>
      entitiesOf(context)
        .filter((meta) => (meta.class as object) === key)
        .map((meta) => this.map(context, meta)),
    );
    const [entity, another] = found;
    const name = typeof key === 'function' ? key.name : 'object';
    if (!entity) {
      const where = connection === undefined ? 'any connection' : `connection '${connection}'`;
      throw new CoreConfigurationError(`Entity ${name} is not registered in ${where}.`);
    }
    if (another) {
      throw new CoreConfigurationError(`Entity ${name} is on several connections: declare which with @RestModel({ connection }).`);
    }
    return entity;
  }
}

function entitiesOf({ orm }: OrmContext): EntityMetadata[] {
  return [...(orm.getMetadata() as Iterable<EntityMetadata>)];
}

function metaOf(ref: object): EntityMetadata | undefined {
  return ref instanceof EntitySchema ? (ref.meta as EntityMetadata) : undefined;
}

function classOf(ref: ModelRef): object | undefined {
  if (typeof ref === 'function') return ref;
  return typeof ref === 'object' ? (metaOf(ref)?.class as object | undefined) : undefined;
}

/** The schema MikroORM 7 links to a class made by `defineEntity`. */
function schemasOf(key: object): object[] {
  const { REGISTRY } = EntitySchema as unknown as { REGISTRY?: { get(key: object): object | undefined } };
  const schema = REGISTRY?.get(key);
  return schema ? [schema] : [];
}

const hasOptions = (ref: ModelRef): boolean => Object.keys(getModelOptions(ref)).length > 0;

function sourceOf(ref: object, { context, meta, columns }: MappedEntity): ModelSource {
  const timestamps = timestampsOf(columns);
  const managed = new Set(timestamps);
  const schema = schemaOf(meta, context);
  return {
    ref,
    name: meta.className,
    table: meta.tableName,
    ...(schema === undefined ? {} : { schema }),
    connection: context.name,
    primaryKey: (meta.primaryKeys).flatMap((name) => propertyOf(meta, name).fieldNames),
    columns: [...columns.values()].map((column) => definitionOf(column, managed)),
    relations: Object.fromEntries(
      meta.relations
        .map((property) => [property.name, relationOf(ref, meta, property, context)] as const)
        .filter((entry): entry is readonly [string, SourceRelation] => entry[1] !== null),
    ),
    timestamps,
    hidden: [...columns.values()].filter(({ property }) => property.hidden).map(({ name }) => name),
  };
}

/** The schema to qualify a table with; `undefined` for the one the server already uses. */
export function schemaOf(meta: EntityMetadata, { orm, platform }: OrmContext): string | undefined {
  const schema = meta.schema ?? orm.config.get('schema');
  return schema === undefined || schema === '*' || schema === platform.getDefaultSchemaName() ? undefined : schema;
}

function propertyOf(meta: EntityMetadata, name: string): EntityProperty {
  const property = (meta.properties as Record<string, EntityProperty>)[name];
  if (!property) throw new CoreConfigurationError(`${meta.className} has no property '${name}'.`);
  return property;
}

/** `null` for relations over several columns, which the contract cannot express. */
function relationOf(ref: object, meta: EntityMetadata, property: EntityProperty, context: OrmContext): SourceRelation | null {
  const targetMeta = property.targetMeta;
  if (!targetMeta) return null;
  const target = (): ModelRef => targetMeta.class as object;
  if (property.kind === ReferenceKind.MANY_TO_MANY) return manyToMany(ref, meta, property, targetMeta, target, context);
  if (property.owner || property.kind === ReferenceKind.MANY_TO_ONE) {
    const [localKey, another] = property.joinColumns ?? property.fieldNames;
    const foreignKey = property.referencedColumnNames[0];
    if (localKey === undefined || foreignKey === undefined || another !== undefined) return null;
    return { kind: 'belongsTo', target, localKey, foreignKey };
  }
  const inverse = propertyOf(targetMeta, property.mappedBy);
  const [foreignKey, another] = inverse.joinColumns ?? inverse.fieldNames;
  const localKey = inverse.referencedColumnNames[0];
  if (localKey === undefined || foreignKey === undefined || another !== undefined) return null;
  return { kind: property.kind === ReferenceKind.ONE_TO_ONE ? 'hasOne' : 'hasMany', target, localKey, foreignKey };
}

function manyToMany(
  ref: object,
  meta: EntityMetadata,
  property: EntityProperty,
  targetMeta: EntityMetadata,
  target: () => ModelRef,
  context: OrmContext,
): SourceRelation | null {
  const owner = property.mappedBy ? propertyOf(targetMeta, property.mappedBy) : property;
  const [own, related] = property.mappedBy
    ? [owner.inverseJoinColumns, owner.joinColumns]
    : [owner.joinColumns, owner.inverseJoinColumns];
  const pivot = entitiesOf(context).find((meta) => isEntity(meta, owner.pivotEntity) || meta.tableName === owner.pivotTable);
  const [parentKey, relatedKey] = [own[0], related[0]];
  if (own.length > 1 || related.length > 1) return null;
  // The inverse side may be one MikroORM added: the owner is the one the application wrote.
  const label = property.mappedBy ? `${targetMeta.className}.${owner.name}` : `${meta.className}.${property.name}`;
  const fail = (reason: string) => new CoreConfigurationError(`${label}: ${reason}`);
  if (!pivot || parentKey === undefined || relatedKey === undefined) throw fail('its pivot table is not mapped.');
  const columns = mapColumns(pivot);
  const keyOf = (name: string, side: EntityMetadata): string => {
    const column = columns.get(name);
    if (!column) throw fail(`its pivot ${pivot.className} has no column '${name}'.`);
    // A pivot entity may declare its foreign keys as plain values: they hold the primary key.
    const [key, another] = [referencedColumn(column) ?? side.primaryKeys.flatMap((id) => propertyOf(side, id).fieldNames)].flat();
    if (key === undefined || another !== undefined) throw fail(`'${name}' of ${pivot.className} does not say which column it refers to.`);
    return key;
  };
  const [localKey, foreignKey] = [keyOf(parentKey, meta), keyOf(relatedKey, targetMeta)];
  const options = pivotOptionsOf(ref, property.name);
  const managed = new Set(timestampsOf(columns));
  const extra = [...columns.values()]
    .filter(({ name, property: { primary } }) => !primary && !managed.has(name) && name !== parentKey && name !== relatedKey)
    .map(({ name }) => name);
  return {
    kind: 'belongsToMany',
    target,
    localKey,
    foreignKey,
    pivot: {
      table: pivot.tableName,
      connection: context.name,
      ...(pivot.class ? { ref: pivot.class as object } : {}),
      parentKey,
      relatedKey,
      columns: options.columns ?? extra,
      ...(options.as === undefined ? {} : { outputKey: options.as }),
    },
  };
}

/** `pivotEntity` is a name in MikroORM 6 and a class in 7. */
function isEntity(meta: EntityMetadata, reference: unknown): boolean {
  return reference !== undefined && (meta.class === reference || meta.className === reference);
}

function referencedColumn(column: MappedColumn | undefined): string | undefined {
  return column?.property.referencedColumnNames?.[column.index];
}

/**
 * Options may name a column by its property (`internalCode`) or by its column. Names nobody knows are an
 * error: a misspelt hidden column would be published.
 */
function columnOptions(options: ModelOptions, { meta, columns }: MappedEntity): ModelOptions {
  const byProperty = new Map<string, string>();
  for (const { name, property } of columns.values()) {
    if (property.fieldNames.length === 1) byProperty.set(property.name, name);
  }
  const resolve = (name: string): string => (columns.has(name) ? name : (byProperty.get(name) ?? name));
  const known = (option: string, name: string): string => {
    const column = resolve(name);
    if (columns.has(column) || (meta.properties as Record<string, unknown>)[name] || options.crossConnectionRelations?.[name]) {
      return column;
    }
    throw new CoreConfigurationError(`${meta.className}: ${option} names '${name}', which it does not have.`);
  };
  const { hidden, fillable, softDelete, hierarchy, fieldKeyUpdate, defaults, fieldsByRole, aggregates } = options;
  const keys = <T>(values: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(values).map(([name, value]) => [resolve(name), value]));
  return {
    ...options,
    ...(hidden ? { hidden: hidden.map((name) => known('hidden', name)) } : {}),
    ...(fillable ? { fillable: fillable.map((name) => known('fillable', name)) } : {}),
    ...(typeof softDelete === 'string' ? { softDelete: resolve(softDelete) } : {}),
    ...(hierarchy === undefined ? {} : { hierarchy: resolve(hierarchy) }),
    ...(fieldKeyUpdate === undefined ? {} : { fieldKeyUpdate: resolve(fieldKeyUpdate) }),
    ...(defaults ? { defaults: keys(defaults) } : {}),
    ...(aggregates ? { aggregates: keys(aggregates) } : {}),
    ...(fieldsByRole
      ? {
          fieldsByRole: Object.fromEntries(
            Object.entries(fieldsByRole).map(([role, names]) => [role, names.map((name) => known('fieldsByRole', name))]),
          ),
        }
      : {}),
  };
}

/** Columns outside a whitelist are neither shown nor written. */
function restrict(options: ModelOptions, { columns }: MappedEntity, allowed: ReadonlySet<string>): ModelOptions {
  const { softDelete } = options;
  const managed = new Set([...timestampsOf(columns), ...(typeof softDelete === 'string' ? [softDelete] : [])]);
  const outside = [...columns.values()].filter(({ name, property }) => !allowed.has(name) && !allowed.has(property.name));
  const names = new Set(outside.map(({ name }) => name));
  const writable = [...columns.values()]
    .filter((column) => !names.has(column.name) && !managed.has(column.name) && !definitionOf(column, managed).generated)
    .map(({ name }) => name);
  return { ...options, hidden: [...(options.hidden ?? []), ...names], fillable: options.fillable ?? writable };
}
