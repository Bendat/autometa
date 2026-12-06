/**
 * Playbook: a feature that fails before any of its scenarios run is written to the Messages stream.
 *
 * `configs/group-without-environment` is a scoped project of its own with two groups. `billing` exports a
 * steps environment; `shipping` exports none, so its feature has nowhere to run and fails with AM2112
 * (D-63). A third feature carries `@scope(returns)`, a group the config does not declare, so it cannot be
 * placed and fails with AM2108. The other two features run. A failed feature has no test case, so the
 * stream reports it as a failed `BEFORE_TEST_RUN` hook, which is what Cucumber's HTML formatter, pretty
 * formatter and JUnit formatter display, and attaches an Autometa `feature-failure` record with the code
 * and the feature.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { autometa, standaloneSummary } from "./support/autometa-cli";

const PROJECT = "configs/group-without-environment";
const NO_ENVIRONMENT = "groups/shipping/tracking/tracking.feature";
const NOT_PLACED = "features/refunds.feature";
const RAN = ["features/opening-hours.feature", "groups/billing/invoices/invoices.feature"];
const FEATURE_FAILURE = "application/vnd.autometa.feature-failure+json";

interface Envelope {
  hook?: { id: string; type: string; name?: string; sourceReference?: { uri?: string } };
  pickle?: { id: string; uri: string };
  testCase?: { id: string; pickleId: string };
  testRunStarted?: { id: string };
  testRunHookStarted?: { id: string; hookId: string; testRunStartedId: string };
  testRunHookFinished?: {
    testRunHookStartedId: string;
    result: { status: string; message?: string; exception?: { type: string; message?: string } };
  };
  attachment?: { mediaType: string; body: string; testRunHookStartedId?: string; testCaseStartedId?: string };
  testRunFinished?: { success: boolean };
}

const scratch = mkdtempSync(join(tmpdir(), "autometa-feature-failures-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const read = (path: string): Envelope[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Envelope);

/** Runs the project standalone and reads its stream. */
const stream = async (name: string, args: readonly string[] = []) => {
  const path = join(scratch, `${name}.ndjson`);
  const run = await autometa(["run", "--standalone", ...args, "--format", `messages:${path}`], { cwd: PROJECT });
  return { run, envelopes: read(path) };
};

/** The feature-failure records of a stream, with the hook each is attached to and that hook's result. */
const failures = (envelopes: Envelope[]) =>
  envelopes.flatMap((e) => {
    if (e.attachment?.mediaType !== FEATURE_FAILURE) return [];
    const started = e.attachment.testRunHookStartedId;
    const finished = envelopes.find((other) => other.testRunHookFinished?.testRunHookStartedId === started)?.testRunHookFinished;
    const hook = envelopes.find((other) => other.testRunHookStarted?.id === started)?.testRunHookStarted?.hookId;
    return [{ record: JSON.parse(e.attachment.body) as Record<string, unknown>, finished, hook, attachment: e.attachment }];
  });

describe("a feature that fails before its scenarios run, in the Messages stream (standalone)", () => {
  it("writes each as a failed test-run hook, while the console report and the exit code are unchanged", async () => {
    const { run, envelopes } = await stream("run");

    // The console report and the exit code: a failed "scenario" named by each feature; the others pass.
    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("AM2112");
    expect(run.output).toContain("AM2108");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 4, Passed: 2, Failed: 2 });

    // Hook before testRunStarted; started, attachment and finished after it; all before testRunFinished.
    const kinds = envelopes.map((e) => Object.keys(e)[0]);
    expect(kinds.indexOf("hook")).toBeLessThan(kinds.indexOf("testRunStarted"));
    expect(kinds.indexOf("testRunStarted")).toBeLessThan(kinds.indexOf("testRunHookStarted"));
    expect(kinds.lastIndexOf("testRunHookFinished")).toBeLessThan(kinds.indexOf("testRunFinished"));
    expect(envelopes.at(-1)?.testRunFinished?.success).toBe(false);

    const found = failures(envelopes);
    expect(found.map((entry) => entry.record.uri).sort()).toEqual([NOT_PLACED, NO_ENVIRONMENT]);
    for (const { record, finished, hook } of found) {
      const declared = envelopes.find((e) => e.hook?.id === hook)?.hook;
      expect(declared).toMatchObject({ type: "BEFORE_TEST_RUN", sourceReference: { uri: record.uri } });
      expect(finished?.result.status).toBe("FAILED");
      expect(finished?.result.exception?.message).toContain(record.code as string);
    }
  });

  it("carries a feature-failure record with the code, the feature and the node: AM2112 for a group without an environment", async () => {
    const { envelopes } = await stream("am2112");
    const found = failures(envelopes).find((entry) => entry.record.uri === NO_ENVIRONMENT);

    expect(found?.attachment.testCaseStartedId).toBeUndefined();
    expect(found?.finished?.result.exception?.type).toBe("NoStepsEnvironmentError");
    expect(found?.record).toEqual({
      version: 1,
      uri: NO_ENVIRONMENT,
      code: "AM2112",
      node: "shipping/tracking",
      message: expect.stringContaining('node "shipping/tracking"'),
    });
  });

  it("carries one for AM2108, a feature that names a group the config does not declare", async () => {
    const { envelopes } = await stream("am2108");
    const found = failures(envelopes).find((entry) => entry.record.uri === NOT_PLACED);

    expect(found?.finished?.result.exception?.type).toBe("ProjectError");
    expect(found?.record).toEqual({
      version: 1,
      uri: NOT_PLACED,
      code: "AM2108",
      node: "returns",
      message: expect.stringContaining('group "returns" is not declared in config.modules.groups'),
    });
  });

  it("writes the failed features' own sources and pickles, runs the others, and invents no test case for them", async () => {
    const { envelopes } = await stream("cases");

    const pickleUri = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle.uri] as const] : [])));
    expect([...pickleUri.values()]).toEqual(expect.arrayContaining([NO_ENVIRONMENT, NOT_PLACED]));
    const ranUris = envelopes.flatMap((e) => (e.testCase ? [pickleUri.get(e.testCase.pickleId)] : [])).sort();
    expect(ranUris).toEqual(RAN);
  });

  it("writes nothing for it in a run that has no such feature", async () => {
    const path = join(scratch, "clean.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);
    expect(envelopes.some((e) => e.hook?.name?.startsWith("Feature could not run"))).toBe(false);
    expect(envelopes.some((e) => e.attachment?.mediaType === FEATURE_FAILURE)).toBe(false);
  });
});

describe("a feature that cannot be placed (AM2108) fails that feature, not the run (D-63)", () => {
  it("is printed by the preflight, and the run goes on with exit code 1, not 2", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("Preflight: 1 error.");
    expect(run.output).toContain("The run continues, and a feature that cannot be placed fails");
    expect(run.output).not.toContain("The run did not start");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 4, Passed: 2, Failed: 2 });
  });

  it("fails the same way without the preflight (--no-preflight)", async () => {
    const run = await autometa(["run", "--standalone", "--no-preflight"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(1);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 4, Passed: 2, Failed: 2 });
  });

  it("fails the same two features under Vitest, whose own result stands, and runs the others", async () => {
    const run = await autometa(["run"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("The run continues, and a feature that cannot be placed fails");
    expect(run.output).toContain('AM2108 error: Feature "features/refunds.feature"');
    expect(run.output).toContain("AM2112: Autometa could not find a steps environment");
    expect(run.output).toMatch(/Test Files\s+2 failed\s*\|\s*2 passed/u);
  });

  it("stops under --strict, with exit code 4, before anything runs", async () => {
    const run = await autometa(["run", "--standalone", "--strict"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(4);
    expect(run.output).toContain("AM2108");
    expect(run.output).toContain("the run did not start (exit code 4)");
  });
});
