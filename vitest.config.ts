import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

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
    ],
    // The CLI's tests import the step bundle they compile; Node must load it, as in a real run (see packages/cli/vitest.config.ts).
    server: { deps: { external: [/[\\/]__modules__\.[cm]js/] } },
  },
  resolve: {
    alias: {
      '~': resolve(__dirname, './src'),
    },
  },
});
