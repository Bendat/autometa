/**
 * NOT PUBLIC API. `@autometa/errors/internal` exists only so Autometa's own packages take the same things for a secret
 * when they mask text: the report, the export of spans and the HTTP client. Nothing exported here carries a semver
 * promise: it may change or disappear in any release, including a patch. Do not import it from your own code.
 */
export { BUILT_IN_QUERY_NAMES, SECRET_SHAPE } from "./secrets";
