import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'packages/**/src/**/*.test.ts',
      'packages/**/test/**/*.test.ts',
      'apps/desktop/src/main/**/*.test.ts',
      'apps/desktop/src/renderer/**/*.test.ts',
      'scripts/**/*.test.ts'
    ],
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000
  }
})
