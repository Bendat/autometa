/**
 * Compile-time only: `tsc` fails when the removed options are accepted again. Vitest does not run this file (it is not a
 * `.spec.ts`), and nothing imports it.
 */
import { defineConfig } from "../index";

const roots = { features: ["features"], steps: ["steps"] };

// `test.groupLogging` was accepted and never read; it is gone.
defineConfig({
  default: {
    roots,
    // @ts-expect-error `groupLogging` was removed: nothing read it.
    test: { groupLogging: true },
  },
});

// The `shim` block was accepted and never read; it is gone.
defineConfig({
  default: {
    roots,
    // @ts-expect-error `shim` was removed: nothing read it.
    shim: {},
  },
});
