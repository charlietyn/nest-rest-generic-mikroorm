/** How the pivot of a many-to-many relation is shown. The ORM has no place to say it. */
export interface PivotOptions {
  /** Key of the pivot in the output (Eloquent `->as()`). Default: `pivot`. */
  readonly as?: string;
  /** Extra pivot columns to return and write (Eloquent `withPivot`). Default: those the pivot entity maps. */
  readonly columns?: readonly string[];
}

const registry = new WeakMap<object, Map<string, PivotOptions>>();

export function registerPivotOptions(entity: object, relation: string, options: PivotOptions): void {
  const declared = registry.get(entity) ?? new Map<string, PivotOptions>();
  declared.set(relation, options);
  registry.set(entity, declared);
}

/** `@RestPivot({ as: 'product_tags', columns: ['position'] })` on a many-to-many property. */
export function RestPivot(options: PivotOptions): PropertyDecorator {
  return (target, property) => registerPivotOptions(target.constructor, String(property), options);
}

export function pivotOptionsOf(entity: object, relation: string): PivotOptions {
  let current: unknown = entity;
  while (typeof current === 'function' && current !== Function.prototype) {
    const found = registry.get(current)?.get(relation);
    if (found) return found;
    current = Object.getPrototypeOf(current);
  }
  return {};
}
