import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// @autometa/dto-builder tests use standard decorators, which need esbuild 0.21+
// (Vitest 2 / Vite 5.4). This root run uses Vitest 1.4, so the package runs under
// its own toolchain through `pnpm --filter @autometa/dto-builder test`, which CI
// runs as a separate step.
export default defineConfig({
  test: {
    include: ['packages/**/*.{test,spec}.ts', 'scripts/**/*.spec.ts'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/legacy/**',
      '**/.reference/**',
      'packages/dto-builder/**',
    ],
  },
  resolve: {
    alias: {
      '~': resolve(__dirname, './src'),
    },
  },
});
