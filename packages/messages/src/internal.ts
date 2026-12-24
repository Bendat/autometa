/**
 * NOT PUBLIC API. `@autometa/messages/internal` exists only so the CLI's terminal summary and the report's Load tab
 * say a load's groups, periods and examples with one set of words, and so `autometa perf` can build an example's view
 * (shared by cli and report; not for projects). Nothing exported here carries a semver promise: it may change in any
 * release, including a patch. Do not import it from your own code; read the load-summary record, which is the contract.
 */
export * from "./perf-wording/index";
export * from "./perf-wording/examples";
export { createScenarioViewsWithBodies } from "./view/reducer";
