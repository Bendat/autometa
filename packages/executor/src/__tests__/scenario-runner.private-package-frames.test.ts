import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScopeNode, ScenarioSummary, StepDefinition } from "@autometa/scopes";
import { getGherkinErrorContext } from "@autometa/errors";
import { afterAll, describe, expect, it, vi } from "vitest";

import { runScenarioExecution } from "../scenario-runner";
import type { ScenarioRunContext } from "../scope-lifecycle";

const workspace = mkdtempSync(join(tmpdir(), "autometa-private-frames-"));
afterAll(() => rmSync(workspace, { recursive: true, force: true }));

/** A project's step file inside a private `@autometa/*` example package, as the cafe example is laid out. */
function examplePackageStepFile(name: string, isPrivate: boolean): string {
  const root = join(workspace, name);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name, ...(isPrivate ? { private: true } : {}) }));
  const file = join(root, "src", "cafe.steps.ts");
  writeFileSync(file, "// step file\n");
  return file;
}

function createScopeNode(kind: ScopeNode<unknown>["kind"]): ScopeNode<unknown> {
  return {
    id: `${kind}-id`,
    kind,
    name: kind,
    mode: "default",
    tags: [],
    pending: false,
    steps: [],
    hooks: [],
    children: [],
  };
}

/** A one-step scenario whose step is defined at `definitionLine` and throws from `throwingFile` at line 43. */
function runOneStep(throwingFile: string, definitionFile: string, frames?: string): Promise<unknown> {
  const scenarioScope = createScopeNode("scenario");
  const featureScope = createScopeNode("feature");
  const featureNode: FeatureNode<unknown> = {
    type: "feature",
    name: "Feature",
    keyword: "Feature",
    feature: {} as never,
    scope: featureScope,
    scenarios: [],
    scenarioOutlines: [],
    rules: [],
    background: undefined,
    listExecutables: () => [],
  };
  const summary: ScenarioSummary<unknown> = {
    id: "summary-private-frames",
    scenario: scenarioScope,
    feature: featureScope,
    ancestors: [],
    steps: [],
  };

  const step: StepDefinition<unknown> = {
    id: "step-private-frames",
    keyword: "Then",
    expression: "the order was accepted",
    handler: () => {
      const error = new Error("ensure(received).toBe(expected)");
      error.stack =
        `Error: ensure(received).toBe(expected)\n` +
        (frames ?? `    at Object.<anonymous> (${throwingFile}:43:31)\n    at runStep (node:internal/process/task_queues:95:5)`);
      throw error;
    },
    options: { tags: [], mode: "default" },
    source: { file: definitionFile, line: 12, column: 1 },
  };

  const execution = {
    id: "scenario-private-frames",
    type: "scenario",
    name: "Private package scenario",
    keyword: "Scenario",
    qualifiedName: "Feature Private package scenario",
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    scope: scenarioScope,
    summary,
    gherkin: { location: { line: 8, column: 1 } } as never,
    gherkinSteps: [{ keyword: "Then ", text: "the order was accepted", location: { line: 6, column: 5 } }] as never,
    steps: [step],
    ancestors: [],
    result: { status: "pending" },
    markPassed: vi.fn(),
    markFailed: vi.fn(),
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
    rule: undefined,
    outline: undefined,
  } as unknown as ScenarioExecution<unknown>;

  const context: ScenarioRunContext<unknown> = {
    world: {},
    parameterRegistry: undefined,
    beforeStepHooks: [],
    afterStepHooks: [],
    invokeHooks: vi.fn(async () => undefined),
  };

  let thrown: unknown;
  return runScenarioExecution(execution, context).catch((error: unknown) => {
    thrown = error;
  }).then(() => thrown);
}

describe("the code frame of a step failure in a package that is not the framework's", () => {
  it("points at the throwing line when the step file is in a private @autometa example package", async () => {
    const stepFile = examplePackageStepFile("@autometa/examples-suite-tree-cafe", true);
    const thrown = await runOneStep(stepFile, stepFile);

    expect(getGherkinErrorContext(thrown as Error)?.code?.location.start.line).toBe(43);
  });

  it("still points at the step definition when the step file is in a published Autometa package", async () => {
    const stepFile = examplePackageStepFile("@autometa/assertions", false);

    const thrown = await runOneStep(stepFile, stepFile);

    expect(getGherkinErrorContext(thrown as Error)?.code?.location.start.line).toBe(12);
  });

  // commander's `parseAsync` is where a dry run's unresolved step threw: a dependency's frame is never the code frame.
  it("does not point into a dependency: the first frame that is not Autometa's or Node's is under node_modules", async () => {
    const stepFile = examplePackageStepFile("@autometa/examples-dependency-frames", true);
    const dependency = join(workspace, "node_modules", "commander", "lib", "command.js");

    const thrown = await runOneStep(
      stepFile,
      stepFile,
      `    at Command.parseAsync (${dependency}:1062:18)\n    at runStep (node:internal/process/task_queues:95:5)`
    );

    // No frame of the project's: the step definition's line (12), as for a timeout.
    expect(getGherkinErrorContext(thrown as Error)?.code?.location.start.line).toBe(12);
  });

  it("skips a dependency's frame for the project's frame beneath it", async () => {
    const stepFile = examplePackageStepFile("@autometa/examples-dependency-then-project", true);
    const dependency = join(workspace, "node_modules", "lodash", "lodash.js");

    const thrown = await runOneStep(
      stepFile,
      stepFile,
      `    at map (${dependency}:10:5)\n    at Object.<anonymous> (${stepFile}:43:31)`
    );

    expect(getGherkinErrorContext(thrown as Error)?.code?.location.start.line).toBe(43);
  });
});
