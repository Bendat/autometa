/**
 * perf-mode lands in stages (D-227); emptied by the command PR.
 *
 * Performance mode reaches main in a stack of pull requests, and `autometa perf` arrives in the last. Until then its
 * config keys and error codes exist in source with no reference page, so the site says nothing of a command that is not
 * released. The config-docs and error-codes checks pass over the entries here, and nothing else: one entry per key (as
 * the config-docs check names it) or code. The command PR documents every one and empties the list.
 */
export const PERF_STAGED: ReadonlySet<string> = new Set(["AM3604"]);
