/**
 * How a scenario is named by what is written in its feature (D-128, D-196): its name, its rule when two scenarios of the
 * feature share the name, and an outline row's cells. The quarantine file's matcher, the report's history key and the
 * AM2114 warning all read it from here, so they cannot drift.
 */

/** As much of a scenario or outline as names it: the name as written (an outline's with its placeholders) and its rule. */
export type NamedScenario = {
  readonly name: string;
  readonly rule?: string | undefined;
};

/** True when `name`, and `rule` if one is given, name the scenario. A quarantine entry without an id is matched by this. */
export const isNamedBy = (scenario: NamedScenario, name: string, rule?: string): boolean =>
  scenario.name === name && (rule === undefined || scenario.rule === rule);

/**
 * The rule that has to be said to name a scenario among the scenarios of its feature (all of them, not only the ones a
 * run selects): its rule when another has its name, nothing when the name is enough, or when it is in no rule.
 */
export const namingRule = (scenario: NamedScenario, feature: readonly NamedScenario[]): string | undefined =>
  feature.filter((other) => isNamedBy(other, scenario.name)).length > 1 ? scenario.rule : undefined;

/** An example row as its key holds it: the `column=value` pairs, sorted by column, joined with `&`. */
export const rowCellsKey = (cells: Readonly<Record<string, string>>): string =>
  Object.keys(cells)
    .sort()
    .map((column) => `${column}=${cells[column]}`)
    .join("&");
