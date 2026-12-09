/**
 * Playbook: a group with no node in the suite tree (AM2532), and a feature that cannot be placed (AM2108).
 *
 * `configs/group-without-node` is a scoped project of its own with two groups. `billing` has a node of its own, with a
 * step. `shipping` has none, so its feature runs on the root's steps (the inheritance rule), and `verify` says so with
 * AM2532, a warning. The run passes, and no feature fails before its scenarios run.
 *
 * `configs/scope-undeclared-group` is a project whose feature carries `@scope(returns)`, a group the config does not
 * declare. That feature fails with AM2108 (D-63); the run goes on, and the other feature runs.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { autometa, standaloneSummary } from "./support/autometa-cli";

const PROJECT = "configs/group-without-node";
const UNDECLARED = "configs/scope-undeclared-group";
const NOT_PLACED = "features/refunds.feature";
const SHIPPING = "groups/shipping/tracking/tracking.feature";
const RAN = ["features/opening-hours.feature", "groups/billing/invoices/invoices.feature", SHIPPING];
const FEATURE_FAILURE = "application/vnd.autometa.feature-failure+json";

const failureRecords = (envelopes: Envelope[]) =>
  envelopes.flatMap((e) => (e.attachment?.mediaType === FEATURE_FAILURE ? [JSON.parse(e.attachment.body) as Record<string, unknown>] : []));

interface Envelope {
  pickle?: { id: string; uri: string };
  testCase?: { id: string; pickleId: string };
  attachment?: { mediaType: string; body: string };
  testRunFinished?: { success: boolean };
}

const scratch = mkdtempSync(join(tmpdir(), "autometa-group-without-node-"));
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

describe("a group with no node runs on the root's steps (AM2532)", () => {
  it("passes: the shipping feature runs on the root's steps, and nothing fails before its scenarios run", async () => {
    const { run, envelopes } = await stream("run");

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("AM2532");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 3, Passed: 3 });
    expect(standaloneSummary(run.output).Failed ?? 0).toBe(0);

    expect(envelopes.some((e) => e.attachment?.mediaType === FEATURE_FAILURE)).toBe(false);
    expect(envelopes.at(-1)?.testRunFinished?.success).toBe(true);

    const pickleUri = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle.uri] as const] : [])));
    const ranUris = envelopes.flatMap((e) => (e.testCase ? [pickleUri.get(e.testCase.pickleId)] : [])).sort();
    expect(ranUris).toEqual([...RAN].sort());
  });

  it("verify prints AM2532 for the shipping module and exits 0", async () => {
    const run = await autometa(["verify"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("AM2532");
    expect(run.output).toContain('The config declares module "shipping/tracking"');
    expect(run.output).toContain(SHIPPING);
  });

  it("verify --strict exits 4, because AM2532 is a warning", async () => {
    const run = await autometa(["verify", "--strict"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(4);
    expect(run.output).toContain("AM2532");
  });
});

describe("a clean run that has no such feature (standalone)", () => {
  it("writes nothing for a failed feature in a run with no such feature", async () => {
    const path = join(scratch, "clean.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);
    expect(envelopes.some((e) => e.attachment?.mediaType === FEATURE_FAILURE)).toBe(false);
  });
});

describe("a feature that names a group the config does not declare fails that feature, not the run (AM2108, D-63)", () => {
  it("is printed by the preflight, and the run goes on with exit code 1, not 2", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: UNDECLARED });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("Preflight: 1 error.");
    expect(run.output).toContain("AM2108");
    expect(run.output).toContain("The run continues, and a feature that cannot be placed fails");
    expect(run.output).not.toContain("The run did not start");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 2, Passed: 1, Failed: 1 });
    // The preflight block (before the run's own report) carries the message and no stack.
    const preflight = run.output.split("The run continues")[0] ?? "";
    expect(preflight).toContain("AM2108");
    expect(preflight).not.toMatch(/^\s+at\s/mu);
  });

  it("fails the same way without the preflight (--no-preflight)", async () => {
    const run = await autometa(["run", "--standalone", "--no-preflight"], { cwd: UNDECLARED });

    expect(run.exitCode, run.output).toBe(1);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 2, Passed: 1, Failed: 1 });
  });

  it("writes a feature-failure record with the code, the feature and the node, and no test case for the feature", async () => {
    const path = join(scratch, "am2108.ndjson");
    await autometa(["run", "--standalone", "--format", `messages:${path}`], { cwd: UNDECLARED });
    const envelopes = read(path);

    expect(failureRecords(envelopes)).toEqual([
      {
        version: 1,
        uri: NOT_PLACED,
        code: "AM2108",
        node: "returns",
        message: expect.stringContaining('group "returns" is not declared in config.modules.groups'),
      },
    ]);
    const pickleUri = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle.uri] as const] : [])));
    const ranUris = envelopes.flatMap((e) => (e.testCase ? [pickleUri.get(e.testCase.pickleId)] : []));
    expect(ranUris).toEqual(["features/opening-hours.feature"]);
  });

  it("fails the same feature under Vitest, whose own result stands, and runs the other", async () => {
    const run = await autometa(["run"], { cwd: UNDECLARED });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("The run continues, and a feature that cannot be placed fails");
    expect(run.output).toContain('AM2108 error: Feature "features/refunds.feature"');
    expect(run.output).toMatch(/Test Files\s+1 failed\s*\|\s*1 passed/u);
  });

  it("stops under --strict, with exit code 4, before anything runs", async () => {
    const run = await autometa(["run", "--standalone", "--strict"], { cwd: UNDECLARED });

    expect(run.exitCode, run.output).toBe(4);
    expect(run.output).toContain("AM2108");
    expect(run.output).toContain("the run did not start (exit code 4)");
  });
});

