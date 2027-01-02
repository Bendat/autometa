/**
 * perf-mode landed in stages (D-227), and the command PR emptied this list.
 *
 * Performance mode reached main in a stack of pull requests, and `autometa perf` arrived in the last. Until then its
 * config keys, error codes and reference headings existed in source with no reference page, so the site said nothing of
 * a command that was not released. The config-docs, error-codes and doc-addresses checks passed over the entries here,
 * and nothing else: one entry per key (as the config-docs check names it), code, or address (a page's id and a heading).
 * Every one is documented now; `perf-staged.spec.ts` keeps the list empty.
 */
export const PERF_STAGED: ReadonlySet<string> = new Set<string>();
