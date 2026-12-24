import type { Dictionary, EntityManager, EntityProperty, FilterQuery } from '@mikro-orm/core';
import type { ModelDefinition, PivotDefinition, RelationDefinition } from '../core/metadata.js';
import type { PivotEntry, PivotLink, PivotPort, TransactionHandle, WritePort } from '../core/ports.js';
import { recordsWith } from '../core/record-key.js';
import type { Row } from '../core/values.js';
import { chunk } from '../core/values.js';
import { toEntityData } from './columns.js';
import { entityRef, managerOf } from './contexts.js';
import { asDriverFailure } from './errors.js';
import type { EntityCatalog, MappedEntity } from './metadata.js';
import type { MikroOrmReads } from './reads.js';

const BATCH = 500;

/** Laravel stores whole seconds; rounding could give a date in the future. */
function now(): Date {
  const date = new Date();
  date.setUTCMilliseconds(0);
  return date;
}

/**
 * A unit of work of its own on the open transaction. Entities of the application's manager are left alone,
 * and a list of writes never makes each flush compare everything written before.
 */
function unitOf(tx: TransactionHandle, connection: string): EntityManager {
  return managerOf(tx, connection).fork({ keepTransactionContext: true });
}

/** Writes through MikroORM's Unit of Work: hooks, subscribers, versions and custom types apply. */
export class MikroOrmWrites implements WritePort {
  constructor(
    private readonly catalog: EntityCatalog,
    private readonly reads: MikroOrmReads,
  ) {}

  async insert(model: ModelDefinition, values: Row, tx: TransactionHandle): Promise<Row> {
    const mapped = this.catalog.entityOf(model);
    const { meta, columns } = mapped;
    const em = unitOf(tx, model.connection);
    const entity = em.create(entityRef(meta), toEntityData(mapped, values) as never, { partial: true });
    await em
      .persist(entity)
      .flush()
      .catch((error: unknown) => {
        throw asDriverFailure(error, mapped);
      });
    const key = Object.fromEntries(
      model.keyColumns.map((name) => {
        const property = columns.get(name)?.property.name as string;
        return [name, values[name] ?? (entity as Dictionary)[property]] as const;
      }),
    );
    return this.stored(model, key, tx);
  }

  async update(model: ModelDefinition, key: Row, values: Row, tx: TransactionHandle): Promise<Row> {
    const mapped = this.catalog.entityOf(model);
    const em = unitOf(tx, model.connection);
    const entities = await this.load(em, model, [key]);
    const data = toEntityData(mapped, values);
    try {
      for (const entity of entities) em.assign(entity, data as never, { mergeObjectProperties: false });
      await em.flush();
    } catch (error) {
      throw asDriverFailure(error, mapped);
    }
    const moved = Object.fromEntries(model.keyColumns.map((name) => [name, values[name] ?? key[name]] as const));
    return this.stored(model, moved, tx);
  }

  softDelete(model: ModelDefinition, keys: readonly Row[], tx: TransactionHandle): Promise<number> {
    return this.mark(model, keys, now(), tx);
  }

  async restore(model: ModelDefinition, key: Row, tx: TransactionHandle): Promise<Row> {
    await this.mark(model, [key], null, tx);
    return this.stored(model, key, tx);
  }

  async delete(model: ModelDefinition, keys: readonly Row[], tx: TransactionHandle): Promise<number> {
    const em = unitOf(tx, model.connection);
    const entities = await this.load(em, model, keys);
    for (const entity of entities) em.remove(entity);
    await em.flush();
    return entities.length;
  }

  private async mark(
    model: ModelDefinition,
    keys: readonly Row[],
    value: Date | null,
    tx: TransactionHandle,
  ): Promise<number> {
    const mapped = this.catalog.entityOf(model);
    if (model.softDeleteColumn === undefined) throw new Error(`${model.name} is not soft-deletable.`);
    const em = unitOf(tx, model.connection);
    const entities = await this.load(em, model, keys);
    for (const entity of entities) {
      em.assign(entity, toEntityData(mapped, { [model.softDeleteColumn]: value }) as never);
    }
    await em.flush();
    return entities.length;
  }

  private async load(em: EntityManager, model: ModelDefinition, keys: readonly Row[]): Promise<object[]> {
    const mapped = this.catalog.entityOf(model);
    const found: object[] = [];
    for (const batch of chunk(keys, BATCH)) {
      const where = { $or: batch.map((key) => toEntityData(mapped, key)) } as FilterQuery<object>;
      found.push(...(await em.find(entityRef(mapped.meta), where, { filters: false })));
    }
    return found;
  }

  private async stored(model: ModelDefinition, key: Row, tx: TransactionHandle): Promise<Row> {
    const columns = model.columns.map(({ name }) => ({ column: name, as: name }));
    const [row] = await this.reads.find({ model, columns, where: recordsWith(model, [key]), order: [] }, tx);
    if (!row) throw new Error(`The ${model.name} just written cannot be read.`);
    return row;
  }
}

/** Links are rows without a life of their own: one statement per call, without entities. */
export class MikroOrmPivots implements PivotPort {
  constructor(
    private readonly catalog: EntityCatalog,
    private readonly reads: MikroOrmReads,
  ) {}

  links(
    relation: RelationDefinition,
    by: { parentKeys?: readonly unknown[]; relatedKeys?: readonly unknown[]; limit?: number },
    tx?: TransactionHandle,
  ): Promise<PivotLink[]> {
    return this.reads.links(relation, by, tx);
  }

  async attach(
    relation: RelationDefinition,
    parentKey: unknown,
    entries: readonly PivotEntry[],
    tx: TransactionHandle,
  ): Promise<void> {
    if (entries.length === 0) return;
    const pivot = pivotOf(relation);
    const entity = this.catalog.pivotOf(pivot);
    const em = managerOf(tx, pivot.connection);
    const rows = entries.map(({ id, values }) => ({
      ...filled(entity, 'onCreate', em),
      ...toEntityData(entity, {
        ...values,
        ...pivot.constraints,
        [pivot.parentKey]: parentKey,
        [pivot.relatedKey]: id,
      }),
    }));
    try {
      for (const batch of chunk(rows, BATCH)) await em.insertMany(entityRef(entity.meta), batch);
    } catch (error) {
      throw asDriverFailure(error, entity);
    }
  }

  async detach(
    relation: RelationDefinition,
    parentKey: unknown,
    relatedKeys: readonly unknown[],
    tx: TransactionHandle,
  ): Promise<number> {
    const pivot = pivotOf(relation);
    const entity = this.catalog.pivotOf(pivot);
    const em = managerOf(tx, pivot.connection);
    let removed = 0;
    for (const batch of chunk(relatedKeys, BATCH)) {
      removed += await em.nativeDelete(entityRef(entity.meta), linkWhere(entity, pivot, parentKey, batch), { filters: false });
    }
    return removed;
  }

  async update(
    relation: RelationDefinition,
    parentKey: unknown,
    relatedKey: unknown,
    values: Row,
    tx: TransactionHandle,
  ): Promise<number> {
    const pivot = pivotOf(relation);
    const entity = this.catalog.pivotOf(pivot);
    const em = managerOf(tx, pivot.connection);
    if (Object.keys(values).length === 0) {
      return (await this.reads.links(relation, { parentKeys: [parentKey], relatedKeys: [relatedKey] }, tx)).length;
    }
    const data = { ...filled(entity, 'onUpdate', em), ...toEntityData(entity, values) };
    try {
      return await em.nativeUpdate(entityRef(entity.meta), linkWhere(entity, pivot, parentKey, [relatedKey]), data, {
        filters: false,
      });
    } catch (error) {
      throw asDriverFailure(error, entity);
    }
  }
}

function pivotOf(relation: RelationDefinition): PivotDefinition {
  if (!relation.pivot) throw new Error(`${relation.name} has no pivot.`);
  return relation.pivot;
}

function linkWhere(
  entity: MappedEntity,
  pivot: PivotDefinition,
  parentKey: unknown,
  relatedKeys: readonly unknown[],
): FilterQuery<object> {
  const fixed = toEntityData(entity, { ...pivot.constraints, [pivot.parentKey]: parentKey });
  const related = entity.columns.get(pivot.relatedKey)?.property.name as string;
  return { ...fixed, [related]: { $in: relatedKeys } };
}

/** What the pivot entity fills by itself, such as timestamps: native statements run no hooks. */
function filled({ meta }: MappedEntity, hook: 'onCreate' | 'onUpdate', em: EntityManager): Dictionary {
  const data: Dictionary = {};
  for (const property of meta.props as EntityProperty<object>[]) {
    const fill = property[hook];
    if (fill && property.persist !== false) data[property.name] = fill({}, em) as unknown;
  }
  return data;
}

