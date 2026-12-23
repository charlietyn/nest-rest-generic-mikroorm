import type { FilterNode, OrderHop, OrderTerm, RelationNode } from '../core/ast.js';
import type { AggregateFunction, ColumnType, ModelDefinition, RelationDefinition } from '../core/metadata.js';
import { columnValue } from '../core/column-values.js';
import { badRequest } from '../core/errors.js';
import type { Dialect, RelationMetric } from '../core/ports.js';
import { writerOf } from './columns.js';
import type { OrmContext } from './contexts.js';
import type { EntityCatalog, MappedEntity } from './metadata.js';
import { schemaOf } from './metadata.js';

/** A piece of SQL with `?` for each value. Names in it come from the ORM's metadata, already quoted. */
export interface Fragment {
  readonly sql: string;
  readonly params: readonly unknown[];
}

const fragment = (sql: string, ...params: unknown[]): Fragment => ({ sql, params });

/** Joins pieces; the template receives their SQL. */
function combine(parts: readonly Fragment[], template: (...sql: string[]) => string): Fragment {
  return { sql: template(...parts.map(({ sql }) => sql)), params: parts.flatMap(({ params }) => params) };
}

/** What an operator compares with: a day, a pattern (`null`), or a value of the column (`unknown`). */
function operandType(operator: string): ColumnType | null {
  if (/date$/i.test(operator)) return 'date';
  return /like|regexp/i.test(operator) ? null : 'unknown';
}

const COMPARISONS = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' } as const;

/**
 * Compiles the core's plans to fragments of one statement for MikroORM's query builder. Values are never
 * written here: they travel as parameters of the ORM. Correlated parts always use an alias of their own.
 */
export class SqlCompiler {
  private aliases = 0;

  constructor(
    private readonly catalog: EntityCatalog,
    private readonly context: OrmContext,
  ) {}

  column(alias: string, name: string): string {
    const { platform } = this.context;
    return `${platform.quoteIdentifier(alias)}.${platform.quoteIdentifier(name)}`;
  }

  /** A column or a value inside a JSON column, which is read as text. */
  operand(alias: string, column: string, path: readonly string[] | undefined): Fragment {
    const name = this.column(alias, column);
    if (!path) return fragment(name);
    if (this.dialect === 'postgres') {
      const steps = path.map((_key, index) => (index === path.length - 1 ? '->>?' : '->?'));
      return fragment(`(${name}${steps.join('')})`, ...path.map((key) => (/^\d{1,9}$/.test(key) ? Number(key) : key)));
    }
    const document = `$${path.map((key) => (/^\d{1,9}$/.test(key) ? `[${key}]` : `.${JSON.stringify(key)}`)).join('')}`;
    if (this.dialect === 'mssql') return fragment(`json_value(${name}, ?)`, document);
    if (this.dialect === 'sqlite') return fragment(`json_extract(${name}, ?)`, document);
    return fragment(`json_unquote(json_extract(${name}, ?))`, document);
  }

  where(model: ModelDefinition, alias: string, node: FilterNode | null): Fragment | null {
    return node && this.node(model, alias, node);
  }

  /** Conditions on a pivot, which may have no model of its own. */
  pivotWhere(entity: MappedEntity, alias: string, nodes: readonly FilterNode[]): Fragment | null {
    if (nodes.length === 0) return null;
    return combine(
      nodes.map((node) => {
        if (node.kind === 'constant') return fragment(node.value ? '1 = 1' : '1 = 0');
        if (node.kind !== 'keys') throw new Error('A pivot is only filtered by keys.');
        return this.keys(entity, alias, node.column, node.values);
      }),
      (...sql) => sql.join(' and '),
    );
  }

  order(model: ModelDefinition, alias: string, term: OrderTerm, metrics: ReadonlyMap<string, Fragment>): Fragment {
    if (term.kind === 'column') return this.operand(alias, term.column, term.path);
    if (term.kind === 'relation') return this.hop(model, alias, term.hops, term.column);
    const metric = metrics.get(term.alias);
    if (!metric) throw new Error(`Unknown metric '${term.alias}'.`);
    return metric;
  }

  metric(alias: string, { relation, where, function: name, column }: RelationMetric): Fragment {
    const target = relation.target();
    const own = this.nextAlias();
    const source = this.related(relation, alias, own, this.where(target, own, where));
    return combine([this.aggregate(own, name, column), source], (value, rest) => `(select ${value} ${rest})`);
  }

  aggregate(alias: string, name: AggregateFunction, column: string): Fragment {
    if (column === '*') return fragment('count(*)');
    const operand = this.column(alias, column);
    // SQL Server averages integers as integers.
    return fragment(name === 'avg' && this.dialect === 'mssql' ? `avg(${operand} * 1.0)` : `${name}(${operand})`);
  }

  private get dialect(): Dialect {
    return this.context.dialect;
  }

  private nextAlias(): string {
    this.aliases += 1;
    return `r${this.aliases}`;
  }

  /** `from target where <linked to the parent> and <filter>`. */
  private related(relation: RelationDefinition, parent: string, own: string, where: Fragment | null): Fragment {
    const target = this.table(this.catalog.entityOf(relation.target()), own);
    const localKey = this.column(parent, relation.localKey);
    const foreignKey = this.column(own, relation.foreignKey);
    const { pivot } = relation;
    const conditions: Fragment[] = [];
    let from = target;
    if (pivot) {
      const link = this.nextAlias();
      const entity = this.catalog.pivotOf(pivot);
      from = `${target} inner join ${this.table(entity, link)} on ${this.column(link, pivot.relatedKey)} = ${foreignKey}`;
      conditions.push(fragment(`${this.column(link, pivot.parentKey)} = ${localKey}`));
      for (const [name, value] of Object.entries(pivot.constraints ?? {})) {
        const column = this.column(link, name);
        conditions.push(value === null ? fragment(`${column} is null`) : fragment(`${column} = ?`, value));
      }
    } else conditions.push(fragment(`${foreignKey} = ${localKey}`));
    if (where) conditions.push(where);
    return combine(conditions, (...sql) => `from ${from} where ${sql.join(' and ')}`);
  }

  private table({ meta, context }: MappedEntity, alias: string): string {
    const { platform } = context;
    const schema = schemaOf(meta, context);
    const table = platform.quoteIdentifier(meta.tableName);
    return `${schema === undefined ? table : `${platform.quoteIdentifier(schema)}.${table}`} as ${platform.quoteIdentifier(alias)}`;
  }

  /** One value per parent, from the related row with the lowest key: no join, so parents never repeat. */
  private hop(model: ModelDefinition, alias: string, hops: readonly OrderHop[], column: string): Fragment {
    const [first, ...rest] = hops;
    if (!first) return fragment(this.column(alias, column));
    const target = first.relation.target();
    const own = this.nextAlias();
    const value = this.hop(target, own, rest, column);
    const source = this.related(first.relation, alias, own, this.where(target, own, first.where));
    const order = target.keyColumns.map((name) => this.column(own, name)).join(', ');
    return combine([value, source], (selected, from) =>
      this.dialect === 'mssql'
        ? `(select top 1 ${selected} ${from} order by ${order})`
        : `(select ${selected} ${from} order by ${order} limit 1)`,
    );
  }

  private node(model: ModelDefinition, alias: string, node: FilterNode): Fragment {
    switch (node.kind) {
      case 'constant':
        return fragment(node.value ? '1 = 1' : '1 = 0');
      case 'group': {
        const children = node.children.map((child) => this.node(model, alias, child));
        return combine(children, (...sql) => `(${sql.join(` ${node.boolean} `)})`);
      }
      case 'keys':
        return this.keys(this.catalog.entityOf(model), alias, node.column, node.values);
      case 'relation':
        return this.exists(alias, node);
      case 'condition':
        return this.condition(model, alias, node);
    }
  }

  private keys(entity: MappedEntity, alias: string, column: string, values: readonly unknown[]): Fragment {
    const bind = this.binder(entity, column, false);
    return fragment(`${this.column(alias, column)} in (${values.map(() => '?').join(', ')})`, ...values.map(bind));
  }

  private exists(alias: string, { relation, where }: RelationNode): Fragment {
    const own = this.nextAlias();
    const source = this.related(relation, alias, own, this.where(relation.target(), own, where));
    return combine([source], (from) => `exists (select 1 ${from})`);
  }

  private condition(model: ModelDefinition, alias: string, node: Extract<FilterNode, { kind: 'condition' }>): Fragment {
    const { operator, path } = node;
    const column = this.operand(alias, node.column, path);
    const bind = this.binder(this.catalog.entityOf(model), node.column, path !== undefined, operandType(operator));
    const given = Array.isArray(node.value) ? (node.value as readonly unknown[]) : [node.value];
    const values = (/like/i.test(operator) ? given.map((value) => this.pattern(value)) : given).map(bind);
    const build = (template: (sql: string) => string, ...params: unknown[]): Fragment =>
      combine([column, fragment('', ...params)], template);
    switch (operator) {
      case 'isNull':
        return build((sql) => `${sql} is null`);
      case 'isNotNull':
        return build((sql) => `${sql} is not null`);
      case 'in':
      case 'notIn': {
        const list = values.map(() => '?').join(', ');
        return build((sql) => `${sql} ${operator === 'in' ? 'in' : 'not in'} (${list})`, ...values);
      }
      case 'between':
      case 'notBetween':
        return build((sql) => `${sql} ${operator === 'between' ? 'between' : 'not between'} ? and ?`, ...values);
      case 'date':
      case 'notDate':
        return build((sql) => `${this.datePart(sql)} ${operator === 'date' ? '=' : '<>'} ?`, ...values);
      case 'like':
      case 'notLike':
        return build((sql) => `${this.textual(sql)} ${operator === 'like' ? 'like' : 'not like'} ?${this.escape}`, ...values);
      case 'ilike':
      case 'notIlike': {
        const negation = operator === 'ilike' ? '' : 'not ';
        return this.dialect === 'postgres'
          ? build((sql) => `${this.textual(sql)} ${negation}ilike ?`, ...values)
          : build((sql) => `lower(${sql}) ${negation}like lower(?)${this.escape}`, ...values);
      }
      case 'ilikeUnaccent':
        return build((sql) => this.unaccented(sql), ...values);
      case 'regexp':
      case 'notRegexp': {
        const negated = operator === 'notRegexp';
        if (this.dialect === 'postgres') return build((sql) => `${this.textual(sql)} ${negated ? '!~' : '~'} ?`, ...values);
        return build((sql) => `${sql} ${negated ? 'not ' : ''}regexp ?`, ...values);
      }
      default:
        return build((sql) => `${sql} ${COMPARISONS[operator]} ?`, ...values);
    }
  }

  /** `\` escapes in a pattern, as it already does in PostgreSQL and MySQL. */
  private get escape(): string {
    return this.dialect === 'mssql' || this.dialect === 'sqlite' ? " escape '\\'" : '';
  }

  /** `[` is one more wildcard for SQL Server only. */
  private pattern(value: unknown): unknown {
    return this.dialect === 'mssql' && typeof value === 'string' ? value.replaceAll('[', '\\[') : value;
  }

  private textual(sql: string): string {
    return this.dialect === 'postgres' ? `${sql}::text` : sql;
  }

  private datePart(sql: string): string {
    if (this.dialect === 'postgres') return `${sql}::date`;
    if (this.dialect === 'mssql') return `cast(${sql} as date)`;
    return `date(${sql})`;
  }

  private unaccented(sql: string): string {
    switch (this.dialect) {
      case 'postgres':
        return `unaccent(${sql}::text) ilike unaccent(?)`;
      case 'mysql':
      case 'mariadb':
        return `convert(${sql} using utf8mb4) collate utf8mb4_unicode_ci like ?`;
      case 'mssql':
        return `${sql} collate Latin1_General_100_CI_AI like ?${this.escape}`;
      default:
        throw badRequest(`The ilikeu operator is not supported on the ${this.dialect} driver.`);
    }
  }

  /** The value as the column compares it. */
  private binder(
    entity: MappedEntity,
    column: string,
    insideJson: boolean,
    operand: ColumnType | null = 'unknown',
  ): (value: unknown) => unknown {
    const mapped = entity.columns.get(column);
    if (!mapped) throw new Error(`${entity.meta.className} has no column '${column}'.`);
    const write = insideJson ? undefined : writerOf(mapped, this.context);
    const type: ColumnType = insideJson ? 'unknown' : mapped.type;
    // PostgreSQL refuses a value of another type; the rest would read '1abc' as 1.
    const checked = this.dialect !== 'postgres' && !write && !insideJson && operand !== null;
    const checkedAs = { name: column, type: operand === 'date' ? operand : mapped.type };
    return (value) => {
      const valid = checked ? columnValue(value, checkedAs, this.dialect) : value;
      return this.bound(write ? write(valid) : valid, type, insideJson);
    };
  }

  private bound(value: unknown, type: ColumnType, insideJson: boolean): unknown {
    if (value instanceof Date) return value.toISOString().replace('T', ' ').replace('Z', '');
    // PostgreSQL gives a quoted literal the type of the column, and refuses what does not fit it, as it does for
    // the text parameters Laravel sends. A bare number would make it fail to find an operator instead.
    if (this.dialect === 'postgres' || insideJson) {
      return typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean' ? String(value) : value;
    }
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'bigint') return value.toString();
    return type === 'datetime' && typeof value === 'string' ? value.replace(/^(\S{10})T(.*?)Z?$/, '$1 $2') : value;
  }
}
