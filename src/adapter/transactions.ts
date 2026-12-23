import type { EntityManager } from '@mikro-orm/core';
import { CoreConfigurationError } from '../core/errors.js';
import type { TransactionHandle, TransactionPort } from '../core/ports.js';
import { CommitQueue } from '../core/transactions.js';
import { ambientManager, managerOf } from './contexts.js';
import type { ContextRegistry } from './contexts.js';

/** One forked manager and one database transaction per outermost call. */
export class MikroOrmTransactions implements TransactionPort {
  private readonly open = new WeakMap<EntityManager, TransactionHandle>();

  constructor(
    private readonly contexts: ContextRegistry,
    private readonly onCallbackError: (error: unknown) => void = () => undefined,
  ) {}

  async run<T>(
    connection: string,
    work: (tx: TransactionHandle) => Promise<T>,
    parent?: TransactionHandle,
  ): Promise<T> {
    const context = this.contexts.get(connection);
    if (parent) {
      managerOf(parent, connection);
      return work(parent);
    }
    const ambient = ambientManager(context);
    if (ambient) {
      // Inside a transaction opened here, such as a hook that calls another service.
      const outer = this.open.get(ambient);
      if (outer) return work(outer);
      // A second transaction would commit on its own, whatever happens to the one around it.
      throw new CoreConfigurationError(
        `A transaction of '${connection}' was opened with em.transactional(): open it with the adapter's transactions.run() instead.`,
      );
    }
    const queue = new CommitQueue(this.onCallbackError);
    const result = await context.orm.em.fork().transactional((em) => {
      const handle = queue.handle(connection, em);
      this.open.set(em, handle);
      return work(handle);
    });
    await queue.flush();
    return result;
  }
}
