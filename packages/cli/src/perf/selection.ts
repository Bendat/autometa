/**
 * Which scenarios a load runs and how often (design performance-mode PF12, PF13; Q-185 items 1 and 2; D-204): a
 * scenario is in the load when it carries `@perf` or any `@perf:` tag, on itself or from its feature, rule or examples.
 * This is perf mode's own rule, not a tag expression, so ordinary tag expressions do not change. `@perf:weight=N` sets
 * the scenario's share of the mix (default 1), and an outline's weight is shared equally by its rows.
 *
 * The tags are read with `@autometa/project`'s grammar, the one its plan checks use (AM1028, AM3604), so what
 * `verify` says about a tag is what the load does with it.
 */
import { DiagnosticError } from "@autometa/errors";
import { AM3604, isPerfTag, perfValueAdvice, readPerfTag } from "@autometa/project";

import type { LoadScenario } from "./load-runtime";

export { AM3604 };

/** One scenario of the mix, and its share. */
export interface WeightedScenario {
  readonly scenario: LoadScenario;
  readonly weight: number;
}

/** Whether a scenario's tags put it in the load. */
export const inTheLoad = (tags: readonly string[]): boolean => tags.some(isPerfTag);

/** The scenario's weight: the innermost `@perf:weight=` wins, an examples' or a scenario's over its feature's. */
const weightOf = (scenario: LoadScenario): number => {
  for (const tag of [...scenario.tags].reverse()) {
    const reading = readPerfTag(tag);
    if (reading?.kind === "weight") {
      return reading.weight;
    }
    if (reading?.kind === "bad-value") {
      throw new DiagnosticError(AM3604, `"${scenario.fullName}" has ${tag}, but ${perfValueAdvice(reading)}.`, { exitCode: 2 });
    }
  }
  return 1;
};

/** The scenarios of the load, in registration order, each with its weight. */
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
