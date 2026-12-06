import type { CoverageFinding, CoverageMeasure, CoverageReport, CoverageScenarioRef, OperationCoverage } from "./types";

const SCENARIOS_LISTED = 5;

const percent = (value: CoverageMeasure): string => (value.percent === null ? "-" : `${value.percent}%`);

/**
 * Escapes what would break a Markdown table cell in a name a person wrote. Backslashes go
 * first, so a name ending in `\` can't swallow the escape added to a following `|`.
 */
const cell = (text: string): string => text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

const code = (text: string): string => `\`${text.replace(/`/g, "'")}\``;

const shortHash = (hash: string): string => {
  const colon = hash.indexOf(":");
  const digest = hash.slice(colon + 1);
  return `${hash.slice(0, colon + 1)}${digest.slice(0, 8)}…`;
};

/** `200+ 404- 4XX+ 500!`: seen (`+`), declared and not seen (`-`), seen and not declared (`!`). */
const statusCell = (operation: OperationCoverage): string => {
  if (operation.state === "not-hit") return "not hit";
  const parts = [
    ...operation.statuses.map((entry) => `${entry.status}${entry.covered ? "+" : "-"}`),
    ...operation.undeclaredStatuses.map((entry) => `${entry.status}!`),
  ];
  return parts.length === 0 ? "-" : parts.map(code).join(" ");
};

const scenarioList = (scenarios: readonly CoverageScenarioRef[]): string => {
  const shown = scenarios.slice(0, SCENARIOS_LISTED).map((scenario) => `"${scenario.name}"${scenario.uri ? ` (${scenario.uri})` : ""}`);
  const more = scenarios.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
};

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

const findingLine = (finding: CoverageFinding): string => {
  const where = finding.scenarios.length > 0 ? `, from ${scenarioList(finding.scenarios)}` : "";
  switch (finding.kind) {
    case "undocumented": {
      // A record holds no path, so without a template the step is what says which call it was.
      const what = finding.template ? code(`${finding.method} ${finding.template}`) : `${code(finding.method)} (no path is recorded)`;
      const steps = finding.steps.length > 0 ? `, ${finding.steps.length === 1 ? "step" : "steps"} ${finding.steps.slice(0, SCENARIOS_LISTED).map((step) => `"${step}"`).join(", ")}` : "";
      return `- **undocumented** ${what}, ${plural(finding.exchanges, "exchange")}${where}${steps}`;
    }
    case "undeclared-status":
      return `- **undeclared status** ${code(finding.operationId)} returned ${finding.status}, ${plural(finding.exchanges, "exchange")}${where}`;
    case "ambiguous":
      return `- **ambiguous match** ${code(finding.operationId)} (${code(finding.template)}) needed the tie-break between templates, ${plural(finding.exchanges, "exchange")}${where}`;
  }
};

/**
 * The summary of a report as Markdown, for a CI step summary or a pull request (design 8.2): the
 * spec and its hash, one line per measure, one row per operation with its statuses, and the
 * findings. It is built from the report alone, so it can be rendered again from a stored
 * `coverage.json`.
 */
export const renderCoverageMarkdown = (report: CoverageReport): string => {
  const { spec, inputs, measures } = report;
  const lines: string[] = [];
  lines.push(`## API coverage: ${spec.name}`, "");
  const facts = [
    code(spec.source),
    `OpenAPI ${spec.declaredVersion}`,
    code(shortHash(spec.hash)),
    ...(inputs.sources !== undefined && inputs.sources > 1 ? [`${inputs.sources} runs merged`] : []),
    `${plural(inputs.exchanges, "exchange")} in ${plural(inputs.scenarios, "scenario")}`,
  ];
  lines.push(facts.join(" · "), "");
  const { gate } = report;
  lines.push(gate ? "| Measure | Covered | Total | % | Gate |" : "| Measure | Covered | Total | % |", gate ? "| --- | ---: | ---: | ---: | ---: |" : "| --- | ---: | ---: | ---: |");
  for (const [label, name] of [["Operations", "operations"], ["Statuses", "statuses"]] as const) {
    const value = measures[name];
    const wanted = gate?.thresholds[name];
    const verdict = wanted === undefined ? "-" : gate?.failures.some((failure) => failure.startsWith(`${name} `)) ? `${wanted}% FAIL` : `${wanted}% pass`;
    lines.push(`| ${label} | ${value.covered} | ${value.total} | ${percent(value)}${gate ? ` | ${verdict}` : ""} |`);
  }
  lines.push("");

  lines.push("| Operation | Endpoint | Statuses | Scenarios |", "| --- | --- | --- | ---: |");
  for (const operation of report.operations) {
    lines.push(
      `| ${cell(code(operation.id))} | ${cell(code(`${operation.method} ${operation.path}`))} | ${cell(statusCell(operation))} | ${operation.scenarios} |`
    );
  }
  lines.push("", "`+` seen, `-` declared and not seen, `!` seen and not declared. `4XX` is one status, covered by any 4xx. `default` is not counted.");

  if (report.findings.length > 0) {
    lines.push("", "### Findings", "", ...report.findings.map(findingLine));
  }
  const notes: string[] = [];
  for (const other of report.skipped.otherSpecs) {
    notes.push(
      `- ${plural(other.exchanges, "exchange")} recorded against another version of ${other.spec ? code(other.spec) : "a spec"} (${code(shortHash(other.specHash))}) are not counted. Run the suite again, or load the spec the run used.`
    );
  }
  if (report.skipped.withoutSpec > 0) {
    notes.push(`- ${plural(report.skipped.withoutSpec, "exchange")} from clients with no spec are not counted.`);
  }
  if (notes.length > 0) {
    lines.push("", "### Not counted", "", ...notes);
  }
  if (gate) {
    lines.push("", gate.passed ? "Gate passed." : `**Gate failed:** ${gate.failures.join("; ")}. Exit code 8.`);
  }
  return `${lines.join("\n")}\n`;
};
