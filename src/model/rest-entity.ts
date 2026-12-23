import type { ModelRef } from '../core/metadata.js';
import { registerModelOptions } from '../core/model-options.js';
import type { ModelOptions } from '../core/model-options.js';

/** Options of version 1. New code declares `@RestModel` or `registerModelOptions`, which say the same. */
export interface RestEntityOptions<T extends object = object> {
  model?: string;
  connection?: string;
  /** Ignored: the ORM knows the primary key. */
  primaryKey?: keyof T & string;
  fieldKeyUpdate?: keyof T & string;
  relations?: readonly (keyof T & string)[];
  /** Whitelist. Columns in neither list are hidden and cannot be written. */
  allowedFields?: readonly (keyof T & string)[];
  hiddenFields?: readonly (keyof T & string)[];
  fieldsByRole?: Readonly<Record<string, readonly (keyof T & string)[]>>;
  hierarchyParentField?: keyof T & string;
  softDeleteField?: keyof T & string;
  defaultPageSize?: number;
  aggregates?: ModelOptions['aggregates'];
}

const whitelists = new WeakMap<object, ReadonlySet<string>>();

export function registerRestEntity<T extends object = object>(entity: ModelRef, options: RestEntityOptions<T> = {}): void {
  const { model, connection, fieldKeyUpdate, relations, allowedFields, hiddenFields, aggregates } = options;
  registerModelOptions(entity, {
    ...(model === undefined ? {} : { model }),
    ...(connection === undefined ? {} : { connection }),
    ...(fieldKeyUpdate === undefined ? {} : { fieldKeyUpdate }),
    ...(relations ? { relations } : {}),
    ...(hiddenFields ? { hidden: hiddenFields } : {}),
    ...(options.fieldsByRole ? { fieldsByRole: options.fieldsByRole } : {}),
    ...(options.hierarchyParentField === undefined ? {} : { hierarchy: options.hierarchyParentField }),
    ...(options.softDeleteField === undefined ? {} : { softDelete: options.softDeleteField }),
    ...(options.defaultPageSize === undefined ? {} : { perPage: options.defaultPageSize }),
    ...(aggregates ? { aggregates } : {}),
  });
  if (allowedFields && typeof entity !== 'string') {
    whitelists.set(entity, new Set([...allowedFields, ...(hiddenFields ?? [])]));
  }
}

/** Decorator form of {@link registerRestEntity}. */
export function RestGenericEntity<T extends object = object>(options: RestEntityOptions<T> = {}): ClassDecorator {
  return (target) => registerRestEntity(target, options);
}

/** Names an entity registered with `allowedFields` admits; `undefined` when it has no whitelist. */
export function whitelistOf(refs: readonly ModelRef[]): ReadonlySet<string> | undefined {
  for (const ref of refs) {
    const found = typeof ref === 'string' ? undefined : whitelists.get(ref);
    if (found) return found;
  }
  return undefined;
}
