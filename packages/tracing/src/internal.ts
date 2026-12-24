/**
 * NOT PUBLIC API. `@autometa/tracing/internal` exists only so `@autometa/traces-fetch` masks what it keeps of a server's
 * spans by the same rules as the run's own export. Nothing exported here carries a semver promise: it may change or
 * disappear in any release, including a patch. Do not import it from your own code.
 */
export { maskText, MESSAGE_LIMIT, NAME_LIMIT } from "./mask";
