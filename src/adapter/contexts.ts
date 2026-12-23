import type { Dictionary, EntityManager, EntityMetadata, EntityName, MikroORM } from '@mikro-orm/core';
import { CoreConfigurationError } from '../core/errors.js';
import type { ConnectionInfo, ConnectionRegistry, Dialect, TransactionHandle } from '../core/ports.js';

/** The part of the ORM's platform the adapter uses. Both majors provide it. */
export interface SqlPlatform {
  quoteIdentifier(name: string): string;
  convertsJsonAutomatically(): boolean;
  getDefaultSchemaName(): string | undefined;
}

/** The query builder both SQL packages (`@mikro-orm/knex` 6, `@mikro-orm/sql` 7) provide. */
export interface SelectBuilder {
  select(fields: readonly unknown[], distinct?: boolean): this;
  where(condition: string, parameters: readonly unknown[]): this;
  orderBy(order: readonly Dictionary[]): this;
  limit(limit: number, offset?: number): this;
  execute(method: 'all', mapResults: false): Promise<Dictionary[]>;
}

interface SqlEntityManager {
  createQueryBuilder(entity: unknown, alias: string): SelectBuilder;
}

/** What the adapter needs of a `MikroORM` instance, whatever its driver and entity list. */
export interface OrmInstance {
  readonly em: EntityManager;
  readonly config: MikroORM['config'];
  getMetadata(): unknown;
}

/** One MikroORM context: a database, its driver and its entities. */
export interface OrmContext {
  readonly name: string;
  readonly orm: OrmInstance;
  readonly dialect: Dialect;
  readonly platform: SqlPlatform;
}

const DIALECTS: readonly (readonly [RegExp, Dialect])[] = [
  [/Postgre/i, 'postgres'],
  [/MariaDb/i, 'mariadb'],
  [/MySql/i, 'mysql'],
  [/MsSql/i, 'mssql'],
  [/Sqlite|LibSql/i, 'sqlite'],
];

function dialectOf(name: string, orm: OrmInstance): Dialect {
  // A driver may be subclassed by the application, so its ancestors count too.
  let type: unknown = orm.config.getDriver().constructor;
  while (typeof type === 'function' && type !== Function.prototype) {
    const { name: className } = type;
    const found = DIALECTS.find(([pattern]) => pattern.test(className));
    if (found) return found[1];
    type = Object.getPrototypeOf(type);
  }
  throw new CoreConfigurationError(`Connection '${name}' does not use a SQL driver of MikroORM.`);
}

/** The application's MikroORM instances by connection name. */
export class ContextRegistry implements ConnectionRegistry {
  private readonly contexts = new Map<string, OrmContext>();

  constructor(instances: Readonly<Record<string, OrmInstance>>) {
    for (const [name, orm] of Object.entries(instances)) {
      const platform = orm.config.getPlatform() as unknown as SqlPlatform;
      this.contexts.set(name, { name, orm, dialect: dialectOf(name, orm), platform });
    }
    if (this.contexts.size === 0) throw new CoreConfigurationError('No MikroORM connection was given.');
  }

  get all(): readonly OrmContext[] {
    return [...this.contexts.values()];
  }

  get(name: string): OrmContext {
    const context = this.contexts.get(name);
    if (!context) throw new CoreConfigurationError(`Unknown connection '${name}'.`);
    return context;
  }

  /** `maxParameters` is left out: MikroORM renders the parameters itself and sends none to the driver. */
  describe(name: string): ConnectionInfo {
    return { name, dialect: this.get(name).dialect };
  }
}

/** The entity manager of an open transaction. Refuses one that belongs to another connection. */
export function managerOf(tx: TransactionHandle, connection: string): EntityManager {
  if (tx.connection !== connection) {
    throw new Error(`A transaction of '${tx.connection}' cannot be used on '${connection}'.`);
  }
  return tx.native as EntityManager;
}

/** The transaction the caller is inside of (`em.transactional`), if any. */
export function ambientManager({ orm }: OrmContext): EntityManager | undefined {
  const current = orm.em.getContext(false);
  return current.isInTransaction() ? current : undefined;
}

/**
 * A manager to read with: the transaction's own, or a new fork. A fork starts with an empty
 * identity map, so nothing one request loaded is ever seen by another.
 */
export function readingManager(context: OrmContext, tx?: TransactionHandle): EntityManager {
  return tx ? managerOf(tx, context.name) : (ambientManager(context) ?? context.orm.em.fork());
}

export function selectFrom(em: EntityManager, meta: EntityMetadata, alias: string): SelectBuilder {
  return (em as unknown as SqlEntityManager).createQueryBuilder(entityRef(meta), alias);
}

/** How the ORM is told which entity: MikroORM 6 has no class for the pivots it creates, only a name. */
export function entityRef(meta: EntityMetadata): EntityName<object> {
  const type: unknown = meta.class;
  return (typeof type === 'function' ? type : meta.className) as EntityName<object>;
}
