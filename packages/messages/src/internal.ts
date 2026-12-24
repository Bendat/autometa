/**
 * NOT PUBLIC API. `@autometa/messages/internal` exists only so the CLI's terminal summary and the report's Load tab
 * say a load's groups and periods with one set of words (shared by cli and report; not for projects). Nothing exported
 * here carries a semver promise: the words may change in any release, including a patch. Do not import it from your own
 * code; read the load-summary record, which is the contract.
 */
export * from "./perf-wording/index";
