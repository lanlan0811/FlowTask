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
  external: ['@flowtask/contracts', '@flowtask/core', 'better-sqlite3', 'fastify', 'zod'],
  noExternal: ['@modelcontextprotocol/sdk']
})
