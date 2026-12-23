import { raw } from '@mikro-orm/core';
import type { Dictionary } from '@mikro-orm/core';
import type { FilterNode } from '../core/ast.js';
import { keysIn } from '../core/ast.js';
import type { ModelDefinition, RelationDefinition } from '../core/metadata.js';
import type { GlobalMetric, PivotLink, ReadPlan, ReadPort, TransactionHandle } from '../core/ports.js';
import type { Row } from '../core/values.js';
import { metricReaderOf, readAsText, readerOf } from './columns.js';
import { readingManager, selectFrom } from './contexts.js';
import type { SelectBuilder } from './contexts.js';
import type { EntityCatalog, MappedEntity } from './metadata.js';
import { SqlCompiler } from './sql.js';
import type { Fragment } from './sql.js';

const MAIN = 't';

interface Output {
  readonly as: string;
  readonly value: Fragment;
  readonly read?: ((value: unknown) => unknown) | undefined;
}

/**
 * Runs the core's plans with MikroORM's query builder: only the asked columns, as raw rows. No entity is
 * built, so reading touches no identity map, no lazy relation and no global filter.
 */
export class MikroOrmReads implements ReadPort {
  constructor(private readonly catalog: EntityCatalog) {}

  async find(plan: ReadPlan, tx?: TransactionHandle): Promise<Row[]> {
    const { model, metrics = [] } = plan;
    const entity = this.catalog.entityOf(model);
    const sql = new SqlCompiler(this.catalog, entity.context);
    const outputs = [
      ...plan.columns.map(({ column, path, as }): Output => {
        const mapped = entity.columns.get(column);
        if (!mapped) throw new Error(`${model.name} has no column '${column}'.`);
        const value = sql.operand(MAIN, column, path);
        const convert = mapped.property.customType?.convertToJSValueSQL?.(value.sql, entity.context.platform as never);
        if (path) return { as, value };
        // A distinct query may only be sorted by what it selects, as it is selected.
        const selected = convert ?? (plan.distinct ? value.sql : readAsText(value.sql, mapped, entity.context));
        return { as, value: { ...value, sql: selected }, read: readerOf(mapped, entity.context) };
      }),
      ...metrics.map((metric): Output => {
        const target = this.catalog.entityOf(metric.relation.target());
        const read = metricReaderOf(target.columns.get(metric.column), metric.function, target.context);
        return { as: metric.alias, value: sql.metric(MAIN, metric), read };
      }),
    ];
    // Metrics are ordered by their place in the output, not computed twice.
    const ordered = new Map(
      metrics.map(({ alias }, index) => {
        const name = entity.context.platform.quoteIdentifier(outputName(plan.columns.length + index));
        return [alias, { sql: name, params: [] } satisfies Fragment] as const;
      }),
    );
    const query = this.query(entity, outputs, sql.where(model, MAIN, plan.where), tx, plan.distinct);
    const order = plan.order.map((term) => {
      const value = sql.order(model, MAIN, term, ordered);
      return { [raw(value.sql, [...value.params])]: term.direction };
    });
    if (order.length) query.orderBy(order);
    if (plan.limit !== undefined) query.limit(plan.limit, plan.offset);
    return rowsOf(query, outputs);
  }

  async count(model: ModelDefinition, where: FilterNode | null, tx?: TransactionHandle): Promise<number> {
    const row = await this.aggregate(model, [{ alias: 'total', function: 'count', column: '*' }], where, tx);
    return Number(row['total']);
  }

  async aggregate(
    model: ModelDefinition,
    metrics: readonly GlobalMetric[],
    where: FilterNode | null,
    tx?: TransactionHandle,
  ): Promise<Row> {
    const entity = this.catalog.entityOf(model);
    const sql = new SqlCompiler(this.catalog, entity.context);
    const outputs = metrics.map((metric): Output => {
      const mapped = entity.columns.get(metric.column);
      const value = sql.aggregate(MAIN, metric.function, metric.column);
      const exact = mapped && metric.function !== 'count' ? readAsText(value.sql, mapped, entity.context) : value.sql;
      return {
        as: metric.alias,
        value: { ...value, sql: exact },
        read: metricReaderOf(mapped, metric.function, entity.context),
      };
    });
    const [row] = await rowsOf(this.query(entity, outputs, sql.where(model, MAIN, where), tx), outputs);
    return row ?? {};
  }

  /** The links of a many-to-many relation, read from the pivot's own entity. */
  async links(
    relation: RelationDefinition,
    by: { parentKeys?: readonly unknown[]; relatedKeys?: readonly unknown[]; limit?: number },
    tx?: TransactionHandle,
  ): Promise<PivotLink[]> {
    const { pivot } = relation;
    if (!pivot) throw new Error(`${relation.name} has no pivot.`);
    const entity = this.catalog.pivotOf(pivot);
    const sql = new SqlCompiler(this.catalog, entity.context);
    const names = [...new Set([pivot.parentKey, pivot.relatedKey, ...pivot.columns])];
    const outputs = names.map((name): Output => {
      const mapped = entity.columns.get(name);
      return {
        as: name,
        value: { sql: sql.column(MAIN, name), params: [] },
        read: mapped && readerOf(mapped, entity.context),
      };
    });
    const conditions = [
      ...Object.entries(pivot.constraints ?? {}).map(([name, value]) => keysIn(name, [value])),
      ...(by.parentKeys ? [keysIn(pivot.parentKey, by.parentKeys)] : []),
      ...(by.relatedKeys ? [keysIn(pivot.relatedKey, by.relatedKeys)] : []),
    ];
    const where = sql.pivotWhere(entity, MAIN, conditions);
    const query = this.query(entity, outputs, where, tx);
    query.orderBy([pivot.parentKey, pivot.relatedKey].map((name) => ({ [raw(sql.column(MAIN, name))]: 'asc' })));
    if (by.limit !== undefined) query.limit(by.limit);
    const rows = await rowsOf(query, outputs);
    return rows.map((row) => ({ parentKey: row[pivot.parentKey], relatedKey: row[pivot.relatedKey], pivot: row }));
  }

  private query(
    { meta, context }: MappedEntity,
    outputs: readonly Output[],
    where: Fragment | null,
    tx: TransactionHandle | undefined,
    distinct = false,
  ): SelectBuilder {
    const query = selectFrom(readingManager(context, tx), meta, MAIN);
    query.select(
      outputs.map(({ value }, index) =>
        raw(`${value.sql} as ${context.platform.quoteIdentifier(outputName(index))}`, [...value.params]),
      ),
      distinct,
    );
    if (where) query.where(where.sql, where.params);
    return query;
  }
}

/** Client names (aliases, JSON paths) never reach the statement: outputs are numbered. */
const outputName = (index: number): string => `c${index}`;

async function rowsOf(query: SelectBuilder, outputs: readonly Output[]): Promise<Row[]> {
  const rows: Dictionary[] = await query.execute('all', false);
  return rows.map((row) => {
    const out: Row = {};
    outputs.forEach(({ as, read }, index) => {
      const value: unknown = row[outputName(index)] ?? null;
      out[as] = read && value !== null ? read(value) : value;
    });
    return out;
  });
}
