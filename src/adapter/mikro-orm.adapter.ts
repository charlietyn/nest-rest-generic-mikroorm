import { Logger } from '@nestjs/common';
import type { DriverError, OrmAdapter } from '../core/ports.js';
import { ContextRegistry } from './contexts.js';
import type { OrmInstance } from './contexts.js';
import { driverErrorOf } from './errors.js';
import { EntityCatalog } from './metadata.js';
import { MikroOrmReads } from './reads.js';
import { MikroOrmTransactions } from './transactions.js';
import { MikroOrmPivots, MikroOrmWrites } from './writes.js';

export interface MikroOrmAdapterOptions {
  /** After-commit callbacks that fail: the data is already committed. */
  onCallbackError?: (error: unknown) => void;
}

/** The shared core's ports over MikroORM 6 or 7. Give it one instance, or several by connection name. */
export class MikroOrmAdapter implements OrmAdapter {
  readonly connections: ContextRegistry;
  readonly metadata: EntityCatalog;
  readonly reads: MikroOrmReads;
  readonly writes: MikroOrmWrites;
  readonly pivots: MikroOrmPivots;
  readonly transactions: MikroOrmTransactions;

  constructor(instances: Readonly<Record<string, OrmInstance>>, options: MikroOrmAdapterOptions = {}) {
    this.connections = new ContextRegistry(instances);
    this.metadata = new EntityCatalog(this.connections);
    this.metadata.assertPivots();
    this.reads = new MikroOrmReads(this.metadata);
    this.writes = new MikroOrmWrites(this.metadata, this.reads);
    this.pivots = new MikroOrmPivots(this.metadata, this.reads);
    this.transactions = new MikroOrmTransactions(this.connections, options.onCallbackError);
    this.warnAboutLocalTime();
  }

  driverError(error: unknown): DriverError | null {
    return driverErrorOf(error);
  }

  /** MikroORM 6 writes dates in the server's time zone by default; the contract reads them as UTC. */
  private warnAboutLocalTime(): void {
    if (new Date().getTimezoneOffset() === 0) return;
    for (const { name, orm } of this.connections.all) {
      if (orm.config.get('forceUtcTimezone') || orm.config.get('timezone') === 'Z') continue;
      new Logger('MikroOrmAdapter').warn(`Connection '${name}' stores local time. Set forceUtcTimezone: true.`);
    }
  }
}
