import { AM2114, type ProjectDiagnostic } from "./diagnostics";
import type { ScenarioInput } from "./model";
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
