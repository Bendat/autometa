import type { ProjectModel, ProjectPlan } from "../pure";
import type { ConformanceProject, HostName, HostRun, ParityCell } from "./types";

/** The parts of a model the kit compares. */
export interface ModelSummary {
  readonly features: Readonly<Record<string, { readonly node: string; readonly origin: string }>>;
  readonly visible: Readonly<Record<string, readonly string[]>>;
  readonly diagnostics: readonly string[];
  readonly profile?: string;
}

/** Reduces a model to what the kit's cases state: placements, visible expressions, codes, profile. */
export const summarizeModel = (model: ProjectModel): ModelSummary => {
  const features: Record<string, { node: string; origin: string }> = {};
  for (const feature of model.features) {
    features[feature.uri] = { node: feature.node, origin: feature.nodeOrigin };
  }
  const visible: Record<string, string[]> = {};
  for (const node of model.nodes) {
    visible[node.id] = node.visible.steps.map((id) => model.steps[id]?.expression.source ?? `<${id}>`);
  }
  return {
    features,
    visible,
    diagnostics: model.diagnostics.map((diagnostic) => diagnostic.code).sort(),
    ...(model.profile ? { profile: model.profile.name } : {}),
  };
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Problems between a model and what the project expects; empty when they agree. `visible` is checked
 * only when the model was loaded with definitions.
 */
export const checkModel = (project: ConformanceProject, model: ProjectModel): string[] => {
  const expected = project.expect.model;
  const actual = summarizeModel(model);
  const problems: string[] = [];

  for (const [uri, want] of Object.entries(expected.features)) {
    const got = actual.features[uri];
    if (!got) {
      problems.push(`feature ${uri} is not in the model`);
    } else if (got.node !== want.node || got.origin !== want.origin) {
      problems.push(`feature ${uri}: expected ${want.node} (${want.origin}), got ${got.node} (${got.origin})`);
    }
  }
  for (const uri of Object.keys(actual.features)) {
    if (!(uri in expected.features)) {
      problems.push(`feature ${uri} is in the model but not expected`);
    }
  }
  if (expected.visible && model.definitions === true) {
    for (const [node, want] of Object.entries(expected.visible)) {
      const got = actual.visible[node];
      if (!same(got, want)) {
        problems.push(`node ${node} sees [${(got ?? []).join(" | ")}], expected [${want.join(" | ")}]`);
      }
    }
  }
  const wantCodes = [...(expected.diagnostics ?? []), ...(model.definitions === true ? (expected.definitionsDiagnostics ?? []) : [])].sort();
  if (!same(actual.diagnostics, wantCodes)) {
    problems.push(`diagnostics [${actual.diagnostics.join(", ")}], expected [${wantCodes.join(", ")}]`);
  }
  if (expected.profile !== undefined && actual.profile !== expected.profile) {
    problems.push(`profile ${actual.profile ?? "none"}, expected ${expected.profile}`);
  }
  return problems;
};

/** The parts of a plan the kit compares: what does not bind, what is unused, and the codes. */
export const summarizePlan = (
  model: ProjectModel,
  plan: ProjectPlan
): { readonly unresolved: Readonly<Record<string, readonly string[]>>; readonly unused: readonly string[]; readonly diagnostics: readonly string[] } => {
  const unresolved: Record<string, string[]> = {};
  for (const scenario of plan.scenarios) {
    for (const step of scenario.steps) {
      if (step.status !== "bound") {
        const entry = `${step.status}: ${step.keyword} ${step.text}`;
        const list = (unresolved[scenario.uri] ??= []);
        if (!list.includes(entry)) {
          list.push(entry);
        }
      }
    }
  }
  for (const list of Object.values(unresolved)) {
    list.sort();
  }
  return {
    unresolved,
    unused: plan.unused.map((id) => model.steps[id]?.expression.source ?? `<${id}>`).sort(),
    diagnostics: plan.diagnostics
      .filter((diagnostic) => diagnostic.code !== "AM2109")
      .map((diagnostic) => diagnostic.code)
      .sort(),
  };
};

/** Problems between a plan and what the project expects; empty when they agree. Needs a model loaded with definitions. */
export const checkPlan = (project: ConformanceProject, model: ProjectModel, plan: ProjectPlan): string[] => {
  const expected = project.expect.model.plan ?? {};
  const actual = summarizePlan(model, plan);
  const problems: string[] = [];
  const want = Object.fromEntries(
    Object.entries(expected.unresolved ?? {}).map(([uri, list]) => [uri, [...list].sort()] as const)
  );
  if (!same(actual.unresolved, want)) {
    problems.push(`plan leaves ${JSON.stringify(actual.unresolved)} unresolved, expected ${JSON.stringify(want)}`);
  }
  const wantUnused = [...(expected.unused ?? [])].sort();
  if (!same(actual.unused, wantUnused)) {
    problems.push(`plan reports [${actual.unused.join(" | ")}] unused, expected [${wantUnused.join(" | ")}]`);
  }
  const wantCodes = [...(expected.diagnostics ?? [])].sort();
  if (!same(actual.diagnostics, wantCodes)) {
    problems.push(`plan diagnostics [${actual.diagnostics.join(", ")}], expected [${wantCodes.join(", ")}]`);
  }
  return problems;
};

const byScenario = (a: { file: string; title: string }, b: { file: string; title: string }): number =>
  a.file === b.file ? a.title.localeCompare(b.title) : a.file.localeCompare(b.file);

/** Problems between what a host reported and what the project expects; empty when they agree. */
export const checkRun = (project: ConformanceProject, run: HostRun, host?: HostName): string[] => {
  const problems: string[] = [];
  const expected = [...project.expect.scenarios].sort(byScenario);
  const actual = [...run.scenarios].sort(byScenario);
  const key = (scenario: { file: string; title: string }): string => `${scenario.file} :: ${scenario.title}`;

  const actualByKey = new Map(actual.map((scenario) => [key(scenario), scenario] as const));
  for (const want of expected) {
    const got = actualByKey.get(key(want));
    if (!got) {
      problems.push(`${key(want)} did not run`);
    } else {
      // A scenario some hosts show differently (a held quarantine) says what each shows.
      const wanted = (host !== undefined ? want.byHost?.[host] : undefined) ?? want.status;
      if (got.status !== wanted) {
        problems.push(`${key(want)} ${got.status}, expected ${wanted}`);
      }
    }
  }
  const expectedKeys = new Set(expected.map(key));
  for (const got of actual) {
    if (!expectedKeys.has(key(got))) {
      problems.push(`${key(got)} ran but is not expected`);
    }
  }

  const wantTrace = project.expect.ordered ? [...project.expect.trace] : [...project.expect.trace].sort();
  const gotTrace = project.expect.ordered ? [...run.trace] : [...run.trace].sort();
  if (!same(gotTrace, wantTrace)) {
    problems.push(`trace [${gotTrace.join(", ")}], expected [${wantTrace.join(", ")}]`);
  }
  return problems;
};

/**
 * One parity cell: `pass` when the run agrees, `known` when it disagrees and the project lists the
 * host as known to, `fail` otherwise. A known case that now passes is a `fail`: the entry is stale.
 */
export const judgeRun = (project: ConformanceProject, host: HostName, mode: string, run: HostRun): ParityCell => {
  const problems = checkRun(project, run, host);
  const known = project.known?.[host];
  if (problems.length === 0) {
    return known === undefined
      ? { project: project.name, host, mode, outcome: "pass" }
      : {
          project: project.name,
          host,
          mode,
          outcome: "fail",
          detail: [`known failure no longer fails: remove it from the project's \`known\` (${known})`],
        };
  }
  return known === undefined
    ? { project: project.name, host, mode, outcome: "fail", detail: problems }
    : { project: project.name, host, mode, outcome: "known", detail: [known] };
};

const SYMBOL: Readonly<Record<ParityCell["outcome"], string>> = {
  pass: "pass",
  fail: "FAIL",
  known: "known",
  "n/a": "n/a",
};

/** The parity table as Markdown: a row per project, a column per host and mode. */
export const renderParityTable = (cells: readonly ParityCell[]): string => {
  const columns = Array.from(new Set(cells.map((cell) => `${cell.host} (${cell.mode})`)));
  const rows = Array.from(new Set(cells.map((cell) => cell.project)));
  const lines = [
    `| Case | ${columns.join(" | ")} |`,
    `| --- | ${columns.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows) {
    const values = columns.map((column) => {
      const cell = cells.find((candidate) => candidate.project === row && `${candidate.host} (${candidate.mode})` === column);
      return cell ? SYMBOL[cell.outcome] : "n/a";
    });
    lines.push(`| \`${row}\` | ${values.join(" | ")} |`);
  }
  return `${lines.join("\n")}\n`;
};
