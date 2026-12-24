import type { SimpleExampleGroup, SimpleFeature, SimpleScenarioOutline } from "@autometa/gherkin";
import type { QuarantineHold } from "@autometa/project/pure";

/** The position of each of an outline's compiled rows among its rows, across the Examples blocks. */
const rowsBefore = (groups: readonly SimpleExampleGroup[], id: string): number => {
  const at = groups.findIndex((group) => group.id === id);
  return groups.slice(0, Math.max(at, 0)).reduce((total, group) => total + group.tableBody.length, 0);
};

/**
 * The ids of the pickles of a feature that its quarantine entries hold, matched as the executor matches them: by the
 * scenario's line, and for an outline by the rows' positions. For a runtime that runs them as any other, and says so.
 */
export function quarantinedPickles(feature: SimpleFeature, holds: readonly QuarantineHold[]): string[] {
  const scenarios = feature.elements.flatMap((element) => ("elements" in element ? element.elements : [element]));
  return holds.flatMap((hold) =>
    scenarios
      .filter((scenario) => scenario.location?.line === hold.line)
      .flatMap((scenario) => {
        if (!("compiledScenarios" in scenario)) return [scenario.id];
        const { compiledScenarios, exampleGroups } = scenario as SimpleScenarioOutline;
        return compiledScenarios
          .filter((row) => hold.rows?.includes(rowsBefore(exampleGroups, row.exampleGroupId) + row.exampleIndex) ?? true)
          .map((row) => row.id);
      })
  );
}
