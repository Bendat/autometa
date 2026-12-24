/**
 * `@jest/expect-utils` is CommonJS. A named import from it fails to link under some ESM loaders
 * (Playwright's, for one: "Named export 'getPath' not found"), and a default import is undefined in
 * the CJS build because the package sets `__esModule`. Read the names off the namespace instead;
 * every other module in this package imports these helpers from here.
 */
import * as expectUtilsNs from "@jest/expect-utils";

export type { Tester } from "@jest/expect-utils";

export const {
  equals,
  getObjectKeys,
  getPath,
  isA,
  iterableEquality,
  pathAsArray,
  subsetEquality,
  typeEquality,
} =
  "equals" in expectUtilsNs
    ? expectUtilsNs
    : (expectUtilsNs as unknown as { default: typeof expectUtilsNs }).default;
