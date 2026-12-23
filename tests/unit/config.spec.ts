import { describe, expect, it } from 'vitest';
import { mergeConfig } from '@charlietyn/nest-rest-generic-mikroorm';

describe('mergeConfig', () => {
  it('deep merges config sections', () => {
    const config = mergeConfig({ filtering: { maxDepth: 3 } });
    expect(config.filtering.maxDepth).toBe(3);
    expect(config.filtering.maxConditions).toBe(100);
  });
});
