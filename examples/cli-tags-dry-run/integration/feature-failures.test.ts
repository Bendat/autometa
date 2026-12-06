/**
 * Playbook: a feature that fails before any of its scenarios run is written to the Messages stream.
 *
 * `configs/group-without-environment` is a scoped project of its own with two groups. `billing` exports a
 * steps environment; `shipping` exports none, so its feature has nowhere to run and fails with AM2112
 * (D-63) while the other two features run. That feature has no test case, so the stream reports it as a
 * failed `BEFORE_TEST_RUN` hook, which is what Cucumber's HTML formatter, pretty formatter and JUnit
 * formatter display, and attaches an Autometa `feature-failure` record with the code and the feature.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { autometa, standaloneSummary } from "./support/autometa-cli";

const PROJECT = "configs/group-without-environment";
const FAILED_FEATURE = "groups/shipping/tracking/tracking.feature";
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

describe("a feature that fails before its scenarios run, in the Messages stream (standalone)", () => {
  it("is a failed test-run hook with the exception, and the console and exit code are unchanged", async () => {
    const path = join(scratch, "run.ndjson");
    const run = await autometa(["run", "--standalone", "--format", `messages:${path}`], { cwd: PROJECT });

    // The console report and the exit code: one failed "scenario" named by the feature, the others pass.
    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("AM2112");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 3, Passed: 2, Failed: 1 });

    const envelopes = read(path);
    const hook = envelopes.find((e) => e.hook?.name?.includes(FAILED_FEATURE))?.hook;
    expect(hook).toMatchObject({ type: "BEFORE_TEST_RUN", sourceReference: { uri: FAILED_FEATURE } });

    // Hook, started, attachment, finished, in that order, all inside testRunStarted..testRunFinished.
    const kinds = envelopes.map((e) => Object.keys(e)[0]);
    const started = envelopes.find((e) => e.testRunHookStarted?.hookId === hook?.id)?.testRunHookStarted;
    expect(started?.testRunStartedId).toBe(envelopes.find((e) => e.testRunStarted)?.testRunStarted?.id);
    expect(kinds.indexOf("hook")).toBeLessThan(kinds.indexOf("testRunStarted"));
    expect(kinds.indexOf("testRunStarted")).toBeLessThan(kinds.indexOf("testRunHookStarted"));
    expect(kinds.indexOf("testRunHookFinished")).toBeLessThan(kinds.indexOf("testRunFinished"));

    const finished = envelopes.find((e) => e.testRunHookFinished?.testRunHookStartedId === started?.id)?.testRunHookFinished;
    expect(finished?.result.status).toBe("FAILED");
    expect(finished?.result.exception).toMatchObject({ type: "NoStepsEnvironmentError", message: expect.stringContaining("AM2112") });
    expect(envelopes.at(-1)?.testRunFinished?.success).toBe(false);
  });

  it("carries a feature-failure record with the code, the feature and the node", async () => {
    const path = join(scratch, "record.ndjson");
    await autometa(["run", "--standalone", "--format", `messages:${path}`], { cwd: PROJECT });
    const envelopes = read(path);

    const started = envelopes.find((e) => e.testRunHookStarted)?.testRunHookStarted;
    const attachment = envelopes.find((e) => e.attachment?.mediaType === FEATURE_FAILURE)?.attachment;
    expect(attachment?.testRunHookStartedId).toBe(started?.id);
    expect(attachment?.testCaseStartedId).toBeUndefined();
    expect(JSON.parse(attachment?.body ?? "{}")).toEqual({
      version: 1,
      uri: FAILED_FEATURE,
      code: "AM2112",
      node: "shipping/tracking",
      message: expect.stringContaining('node "shipping/tracking"'),
    });
  });

  it("writes the failed feature's own source and pickles, runs the other features, and invents no test case for it", async () => {
    const path = join(scratch, "cases.ndjson");
    await autometa(["run", "--standalone", "--format", `messages:${path}`], { cwd: PROJECT });
    const envelopes = read(path);

    const pickleUri = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle.uri] as const] : [])));
    expect([...pickleUri.values()]).toContain(FAILED_FEATURE);
    const ranUris = envelopes.flatMap((e) => (e.testCase ? [pickleUri.get(e.testCase.pickleId)] : [])).sort();
    expect(ranUris).toEqual(["features/opening-hours.feature", "groups/billing/invoices/invoices.feature"]);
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
