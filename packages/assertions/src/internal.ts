/**
 * NOT PUBLIC API. `@autometa/assertions/internal` exists only so `@autometa/http` can read a table's column headings as the
 * table matchers read them, and can keep the values it masks out of assertion records. Nothing exported here carries a semver promise: it may change or disappear in any release, a
 * patch included. Do not import it from your own code.
 */
export { columnPaths } from "./matchers/column-paths";
export { unrecorded, withoutValues } from "./record/modes";
