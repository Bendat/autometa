import { AM2114, AM2115, type ProjectDiagnostic } from "./diagnostics";
import type { DuplicateId, FeatureInput, ScenarioInput } from "./model";
import { namingRule, rowCellsKey } from "./naming";
import { idsOf } from "./quarantine";

/**
 * The cells that tell apart the runs of a scenario that no `@id:` tag names: one empty entry for a plain scenario, one
 * for each row of an outline. Tags are read as a run carries them: feature, rule, scenario and the row's Examples block.
 */
const unnamedRuns = (scenario: ScenarioInput, featureTags: readonly string[]): string[] => {
  const tags = [...featureTags, ...(scenario.ruleTags ?? []), ...(scenario.tags ?? [])];
  if (idsOf(tags).length > 0) {
    return [];
  }
  if (scenario.kind === "scenario") {
    return [""];
  }
  const blockOfRow = (scenario.exampleRows ?? []).flatMap((count, block) => Array<number>(count).fill(block));
  return (scenario.exampleCells ?? [])
    .filter((_cells, row) => idsOf(scenario.exampleTags?.[blockOfRow[row] ?? -1] ?? []).length === 0)
    .map(rowCellsKey);
};

const describeGroup = (uri: string, group: readonly ScenarioInput[]): string => {
  const [first] = group as readonly [ScenarioInput];
  const under = first.rule === undefined ? "" : ` under Rule "${first.rule}"`;
  const where = group.map((scenario) => `${uri}:${scenario.line}`).join(", ");
  return (
    `${group.length} scenarios named "${first.name}"${under} cannot be told apart (${where}). ` +
    "Their history in a report follows their order in the file, and a quarantine entry cannot name one of them.\n" +
    "Tag one of them @id:<value>, with a value no other scenario has, or rename it."
  );
};

/**
 * AM2114 (D-196): scenarios of one feature that share a rule and a name, and an outline row's cells, with no `@id:` tag.
 * One warning for each rule and name, at the second of them.
 */
export const indistinctFindings = (
  uri: string,
  featureTags: readonly string[],
  scenarios: readonly ScenarioInput[]
): ProjectDiagnostic[] => {
  const groups = new Map<string, ScenarioInput[]>();
  for (const scenario of scenarios) {
    const key = JSON.stringify([namingRule(scenario, scenarios) ?? null, scenario.name]);
    groups.set(key, [...(groups.get(key) ?? []), scenario]);
  }
  return [...groups.values()].flatMap((group): ProjectDiagnostic[] => {
    const runs = group.map((scenario) => new Set(unnamedRuns(scenario, featureTags)));
    const clashing = group.filter((_scenario, at) =>
      [...(runs[at] as Set<string>)].some((cells) => runs.some((other, index) => index !== at && other.has(cells)))
    );
    const second = clashing[1];
    return second === undefined
      ? []
      : [{ code: AM2114, severity: "warning", message: describeGroup(uri, clashing), uri, line: second.line }];
  });
};

/** Every `@id:` value a scenario or outline carries, from any of the tags its runs carry, once each. */
const idsCarried = (scenario: ScenarioInput, featureTags: readonly string[]): Set<string> =>
  new Set(idsOf([...featureTags, ...(scenario.ruleTags ?? []), ...(scenario.tags ?? []), ...(scenario.exampleTags ?? []).flat()]));

/**
 * The `@id:` values that two or more scenarios or outlines of the project carry (D-196), with where each of them is. The
 * rows and Examples blocks of one outline are one outline, so they are not duplicates of each other.
 */
export const duplicateIdsOf = (features: readonly FeatureInput[]): DuplicateId[] => {
  const carriers = new Map<string, DuplicateId["at"][number][]>();
  for (const feature of features) {
    for (const scenario of feature.scenarios ?? []) {
      for (const id of idsCarried(scenario, feature.tags ?? [])) {
        carriers.set(id, [...(carriers.get(id) ?? []), { uri: feature.uri, line: scenario.line }]);
      }
    }
  }
  return [...carriers].flatMap(([id, at]) => (at.length > 1 ? [{ id, at }] : []));
};

/** AM2115: one error for each duplicated id, at the second scenario that carries it. */
export const duplicateIdFindings = (duplicates: readonly DuplicateId[]): ProjectDiagnostic[] =>
  duplicates.map(({ id, at }) => {
    const second = at[1] as DuplicateId["at"][number];
    return {
      code: AM2115,
      severity: "error",
      message:
        `@id:${id} is on ${at.length} scenarios (${at.map((place) => `${place.uri}:${place.line}`).join(", ")}). ` +
        "An id names one scenario: these share a history in a report, and a quarantine entry cannot name one of them.\n" +
        "Give each its own value. An @id: tag on a Feature or a Rule is on every scenario under it, so write it on the scenario.",
      uri: second.uri,
      line: second.line,
    };
  });
