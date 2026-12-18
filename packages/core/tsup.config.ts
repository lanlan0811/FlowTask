import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: false,
  target: 'node22',
  outDir: 'dist',
  outExtension: () => ({ js: '.cjs' }),
  external: ['better-sqlite3', '@flowtask/contracts', 'drizzle-orm']
})
