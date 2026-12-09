import type { SimpleExampleGroup } from "@autometa/gherkin";
import type { ScenarioExecution, ScenarioOutlineExample } from "@autometa/test-builder";

/** The Examples row a scenario came from: its 0-based index in its table, and its cells by header, as written. */
export interface ScenarioExampleInfo {
  readonly index: number;
  readonly values: Readonly<Record<string, string>>;
}

export function isScenarioOutlineExample<World>(
  execution: ScenarioExecution<World>
): execution is ScenarioOutlineExample<World> {
  return execution.type === "example";
}

/** The cells of one row by header; a header with no text is left out. */
export function buildExampleValues(
  group: SimpleExampleGroup,
  index: number
): Readonly<Record<string, string>> {
  const values: Record<string, string> = {};
  const headers = group.tableHeader;
  const row = group.tableBody[index] ?? [];
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    if (header === undefined || header.length === 0) {
      continue;
    }
    values[header] = row[i] ?? "";
  }
  return Object.freeze(values);
}

/** The row of an outline scenario, or `undefined` for a scenario that is not one. */
export function scenarioExampleOf<World>(
  execution: ScenarioExecution<World>
): ScenarioExampleInfo | undefined {
  return isScenarioOutlineExample(execution)
    ? { index: execution.exampleIndex, values: buildExampleValues(execution.exampleGroup, execution.exampleIndex) }
    : undefined;
}
