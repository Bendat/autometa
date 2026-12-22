import { defineConfig } from 'vitest/config';

// The root run is every package's own run in one process: each directory under packages/ is a project that reads
// that package's vitest.config.ts, so its timeouts, include and exclude lists, aliases and setup apply here too.
// A setting a package's tests need belongs in the package's config, never here.
export default defineConfig({
  test: {
    projects: [
      'packages/*',
      {
        // The repository's own scripts, which belong to no package.
        test: { name: 'scripts', include: ['scripts/**/*.spec.ts'] },
      },
    ],
  },
});
