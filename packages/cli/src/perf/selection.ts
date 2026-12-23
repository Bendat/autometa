/**
 * Which scenarios a load runs and how often (design performance-mode PF12, PF13; Q-185 items 1 and 2): a scenario is
 * in the load when it carries `@perf` or any `@perf:` tag, on itself or from its feature, rule or examples. This is perf
 * mode's own rule, not a tag expression, so ordinary tag expressions do not change. `@perf:weight=N` sets the scenario's
 * share of the mix (default 1), and an outline's weight is shared equally by its rows.
 */
import { DiagnosticError } from "@autometa/errors";

import type { LoadScenario } from "./load-runtime";

/** A scenario tag that weights the mix is not a positive number. Exit code 2. */
export const AM3604 = "AM3604";

/** The tag that puts a scenario in the load. */
export const PERF_TAG = "@perf";
/** The prefix of every tag perf mode reads. */
export const PERF_TAG_PREFIX = "@perf:";
/** The tag that weights a scenario: `@perf:weight=3`. */
export const PERF_WEIGHT_PREFIX = "@perf:weight=";

/** One scenario of the mix, and its share. */
export interface WeightedScenario {
  readonly scenario: LoadScenario;
  readonly weight: number;
}

/** Whether a scenario's tags put it in the load. */
export const inTheLoad = (tags: readonly string[]): boolean =>
  tags.some((tag) => tag === PERF_TAG || tag.startsWith(PERF_TAG_PREFIX));

const weightOf = (scenario: LoadScenario): number => {
  const tag = [...scenario.tags].reverse().find((candidate) => candidate.startsWith(PERF_WEIGHT_PREFIX));
  if (tag === undefined) {
    return 1;
  }
  const text = tag.slice(PERF_WEIGHT_PREFIX.length);
  const weight = Number(text);
  if (text.trim() === "" || !Number.isFinite(weight) || weight <= 0) {
    throw new DiagnosticError(
      AM3604,
      `"${scenario.fullName}" has ${tag}, but a weight is a number above 0, such as @perf:weight=3.`,
      { exitCode: 2 }
    );
  }
  return weight;
};

/**
 * The scenarios of the load, in registration order, each with its weight. The innermost `@perf:weight=` wins: an
 * examples' or a scenario's over its feature's.
 */
export function selectLoad(scenarios: readonly LoadScenario[]): WeightedScenario[] {
  const selected = scenarios.filter((scenario) => inTheLoad(scenario.tags));
  const rows = new Map<string, number>();
  for (const scenario of selected) {
    if (scenario.outlineId !== undefined) rows.set(scenario.outlineId, (rows.get(scenario.outlineId) ?? 0) + 1);
  }
  return selected.map((scenario) => ({
    scenario,
    weight: weightOf(scenario) / (scenario.outlineId !== undefined ? (rows.get(scenario.outlineId) ?? 1) : 1),
  }));
}
