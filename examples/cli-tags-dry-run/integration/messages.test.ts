/**
 * Playbook: `autometa run --format messages[:path]` (standalone runtime).
 *
 * The run is written as Cucumber Messages, one JSON object per line. Each test spawns the built
 * CLI, reads the file back and checks it the way a reader would: by following ids from a
 * `testStepFinished` to its test case and pickle.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { EXAMPLE_ROOT, autometa } from "./support/autometa-cli";

interface Envelope {
  meta?: { protocolVersion: string; implementation: { name: string } };
  source?: { uri: string };
  gherkinDocument?: { uri: string };
  pickle?: { id: string; uri: string; name: string; steps: { id: string; text: string }[] };
  stepDefinition?: { id: string; pattern: { source: string }; sourceReference?: { uri: string; location?: { line: number } } };
  hook?: { id: string; type: string; name?: string; sourceReference?: { uri?: string; location?: { line: number } } };
  testRunStarted?: { id: string };
  testCase?: { id: string; pickleId: string; testSteps: { id: string; pickleStepId?: string; hookId?: string; stepDefinitionIds?: string[] }[] };
  testCaseStarted?: { id: string; testCaseId: string; attempt: number };
  testStepFinished?: { testCaseStartedId: string; testStepId: string; testStepResult: { status: string; message?: string } };
  testCaseFinished?: { testCaseStartedId: string };
  testRunFinished?: { success: boolean };
}

const scratch = mkdtempSync(join(tmpdir(), "autometa-messages-"));
const defaultOutput = join(EXAMPLE_ROOT, "reports", "run.ndjson");

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
  rmSync(join(EXAMPLE_ROOT, "reports"), { recursive: true, force: true });
});

function read(path: string): Envelope[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Envelope);
}

/** Scenario name and step statuses of every test case, in the order they finished. */
function outcomes(envelopes: Envelope[]): { name: string; statuses: string[] }[] {
  const pickles = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle] as const] : [])));
  const testCases = new Map(envelopes.flatMap((e) => (e.testCase ? [[e.testCase.id, e.testCase] as const] : [])));
  const attempts = new Map(envelopes.flatMap((e) => (e.testCaseStarted ? [[e.testCaseStarted.id, e.testCaseStarted] as const] : [])));
  const byAttempt = new Map<string, string[]>();
  for (const { testStepFinished } of envelopes) {
    if (!testStepFinished) continue;
    const list = byAttempt.get(testStepFinished.testCaseStartedId) ?? [];
    list.push(testStepFinished.testStepResult.status);
    byAttempt.set(testStepFinished.testCaseStartedId, list);
  }
  return envelopes.flatMap((e) => {
    if (!e.testCaseFinished) return [];
    const attempt = attempts.get(e.testCaseFinished.testCaseStartedId);
    const testCase = attempt && testCases.get(attempt.testCaseId);
    const pickle = testCase && pickles.get(testCase.pickleId);
    return pickle ? [{ name: pickle.name, statuses: byAttempt.get(e.testCaseFinished.testCaseStartedId) ?? [] }] : [];
  });
}

describe("autometa run --format messages (standalone)", () => {
  it("writes the selected scenarios as a Messages stream: --format messages:<path> --tags @smoke", async () => {
    const path = join(scratch, "smoke.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${path}`]);

    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);

    // The stream opens with meta and ends with the run's verdict.
    expect(envelopes[0]?.meta).toMatchObject({ protocolVersion: expect.any(String), implementation: { name: "autometa" } });
    expect(envelopes.at(-1)?.testRunFinished).toEqual(expect.objectContaining({ success: true }));

    // Sources, Gherkin documents and pickles come from Cucumber's own parser, before the run starts.
    const firstRun = envelopes.findIndex((e) => e.testRunStarted);
    const beforeRun = envelopes.slice(0, firstRun);
    expect(beforeRun.filter((e) => e.source).map((e) => e.source?.uri)).toEqual(
      expect.arrayContaining(["features/orders.feature", "features/payments.feature"])
    );
    expect(beforeRun.some((e) => e.gherkinDocument)).toBe(true);
    expect(beforeRun.some((e) => e.stepDefinition?.pattern.source === "I order {int} {drink}(s)")).toBe(true);

    // The outline row, a scenario inside a Rule and a scenario of another feature all ran and passed.
    const done = outcomes(envelopes).filter((outcome) => outcome.statuses.length > 0);
    const ran = done.filter((outcome) => outcome.statuses.every((status) => status === "PASSED")).map((o) => o.name);
    expect(ran).toEqual(
      expect.arrayContaining(["Order a single espresso", "Order a small latte", "A member orders a medium latte", "Pay by card"])
    );
  });

  it("links every test step to a pickle step and a registered definition", async () => {
    const path = join(scratch, "links.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);

    const pickleSteps = new Set(envelopes.flatMap((e) => e.pickle?.steps.map((step) => step.id) ?? []));
    const definitions = new Set(envelopes.flatMap((e) => (e.stepDefinition ? [e.stepDefinition.id] : [])));
    const hooks = new Set(envelopes.flatMap((e) => (e.hook ? [e.hook.id] : [])));
    const testCases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    expect(testCases.length).toBeGreaterThan(0);
    for (const testCase of testCases) {
      for (const step of testCase.testSteps) {
        if (step.pickleStepId !== undefined) {
          expect(pickleSteps.has(step.pickleStepId), `pickle step ${step.pickleStepId}`).toBe(true);
          for (const id of step.stepDefinitionIds ?? []) {
            expect(definitions.has(id), `step definition ${id}`).toBe(true);
          }
        } else {
          expect(hooks.has(step.hookId ?? ""), `hook ${step.hookId}`).toBe(true);
        }
      }
    }
  });

  it("points every step definition and hook at the line of the user's step file, relative to the project", async () => {
    const path = join(scratch, "sources.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);

    // The CLI compiles the step files into a cache bundle; the references are the user's own files, not the bundle's.
    const references = envelopes.flatMap((e) => [
      ...(e.stepDefinition?.sourceReference ? [{ kind: "step", label: e.stepDefinition.pattern.source, ...e.stepDefinition.sourceReference }] : []),
      // The executor's own hooks (scenario cleanups, the feature store) are named "Autometa: ..." and have no source of the user's.
      ...(e.hook?.sourceReference && !e.hook.name?.startsWith("Autometa: ") ? [{ kind: "hook", label: e.hook.type, ...e.hook.sourceReference }] : []),
    ]);
    expect(references.filter((reference) => reference.kind === "step").length).toBeGreaterThan(5);
    expect(references.filter((reference) => reference.kind === "hook").length).toBeGreaterThan(0);
    for (const reference of references) {
      expect(reference.uri, `${reference.kind} ${reference.label}`).toMatch(/^src\/[\w./-]+\.ts$/u);
      expect(reference.uri).not.toContain("node_modules");
      expect(reference.uri).not.toContain("\\");
    }

    // The line is where the definition is written: the step's expression is on that line of that file.
    const orderSteps = references.filter((reference) => reference.kind === "step" && reference.uri === "src/steps/orders.steps.ts");
    expect(orderSteps.length).toBeGreaterThan(0);
    const lines = readFileSync(join(EXAMPLE_ROOT, "src", "steps", "orders.steps.ts"), "utf8").split("\n");
    for (const reference of orderSteps) {
      expect(lines[(reference.location?.line ?? 0) - 1], reference.label).toContain(reference.label);
    }
    const hookLines = readFileSync(join(EXAMPLE_ROOT, "src", "step-definitions.ts"), "utf8").split("\n");
    const beforeFeature = references.find((reference) => reference.kind === "hook" && reference.label === "BEFORE_TEST_RUN");
    expect(hookLines[(beforeFeature?.location?.line ?? 0) - 1]).toContain("BeforeFeature");
  });

  it("records a failing scenario with its message and exits 1: --tags @typo", async () => {
    const path = join(scratch, "failed.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@typo", "--format", `messages:${path}`]);

    expect(run.exitCode, run.output).toBe(1);
    const envelopes = read(path);
    expect(envelopes.at(-1)?.testRunFinished).toEqual(expect.objectContaining({ success: false }));
    const failed = envelopes.flatMap((e) => (e.testStepFinished?.testStepResult.status === "FAILED" ? [e.testStepFinished] : []));
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0]?.testStepResult.message).toContain("No step definition matched");
  });

  it("writes reports/run.ndjson in the working folder when --format has no path", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", "messages"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(existsSync(defaultOutput)).toBe(true);
    expect(read(defaultOutput).at(-1)?.testRunFinished).toBeDefined();
  });

  it("stops with AM1012 and exit code 2 for an unsupported format, before any scenario runs: --format junit", async () => {
    const run = await autometa(["run", "--standalone", "--format", "junit"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain('AM1012 error: Unsupported format "junit"');
    expect(run.journal).toEqual([]);
  });

  it("stops with AM1012 for an empty path: --format messages:", async () => {
    const run = await autometa(["run", "--standalone", "--format", "messages:"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain("AM1012 error: The format \"messages\" has an empty path");
  });

  it("writes nothing in a dry run and says so with AM3104: --dry-run --format messages:<path>", async () => {
    const path = join(scratch, "dry.ndjson");
    const run = await autometa(["run", "--standalone", "--dry-run", "--format", `messages:${path}`]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("AM3104 warning:");
    expect(existsSync(path)).toBe(false);
  });

  it("warns with AM3104 and runs on when the file cannot be written", async () => {
    // A path below an existing file cannot be a folder.
    const blocker = join(scratch, "blocker");
    writeFileSync(blocker, "not a folder");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${join(blocker, "run.ndjson")}`]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("AM3104 warning: Could not write");
  });
});
