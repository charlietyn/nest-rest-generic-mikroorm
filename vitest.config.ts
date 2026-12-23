import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Tests import the package by its name, as an application does. The contract server uses the built one.
    alias: { '@charlietyn/nest-rest-generic-mikroorm': fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    env: { CONTRACT_DB_PREFIX: 'agent_mikroorm_test' },
    // Integration files share one database.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: { provider: 'v8', reporter: ['text', 'html'], include: ['src/**'] },
  },
});
