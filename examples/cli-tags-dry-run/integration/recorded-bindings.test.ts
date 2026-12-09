/**
 * Playbook: workers run the definition the plan bound, and never match a step again.
 *
 * `configs/recorded-bindings` is a project of its own with one group. The sentence "the customer asks for
 * a refund" is defined at the root (the standard policy) and in the group `returns` (the express policy),
 * and the feature in the group's module runs the group's own. `autometa run` plans the project once and
 * writes the plan's choice for every step line into the manifest its workers read (`bindings`).
 *
 * Today's matcher and the plan agree, so a run alone cannot tell "recorded" from "matched again". Each test
 * therefore writes a copy of the manifest with one binding changed and hands it to the workers with
 * AUTOMETA_MANIFEST: if a worker matched the step itself it would still run the express policy; the one
 * that runs what the manifest says shows the binding is what is executed. A manifest that no longer fits
 * its feature fails loudly with AM1018 rather than quietly picking something else.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

const PROJECT = "configs/recorded-bindings";
const FEATURE = "groups/returns/late-returns/refunds.feature";

interface Manifest {
  steps: Record<string, { id: string; keyword: string; node: string; expression: { source: string } }>;
  bindings: Record<string, Record<string, { step: string | null }>>;
}

const scratch = mkdtempSync(join(tmpdir(), "autometa-recorded-bindings-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** Runs the project under Vitest the normal way and returns the manifest `autometa run` wrote for it. */
const written = async (): Promise<{ path: string; manifest: Manifest; journal: readonly string[] }> => {
  const run = await autometa(["run", "--verbose"], { cwd: PROJECT });
  expect(run.exitCode, run.output).toBe(0);
  const path = /Wrote project manifest with definitions: (.+)/u.exec(run.output)?.[1]?.trim();
  expect(path, run.output).toBeDefined();
  return { path: path as string, manifest: JSON.parse(readFileSync(path as string, "utf8")) as Manifest, journal: run.journal };
};

const idOf = (manifest: Manifest, keyword: string, source: string): string => {
  const found = Object.values(manifest.steps).find(
    (step) => step.keyword === keyword && step.expression.source === source
  );
  if (!found) {
    throw new Error(`the manifest has no ${keyword} ${source}`);
  }
  return found.id;
};

/** The feature's step lines in file order: the Given, the When and the Then. */
const linesOf = (manifest: Manifest): string[] =>
  Object.keys(manifest.bindings[FEATURE] ?? {}).sort((a, b) => Number(a) - Number(b));

/** A copy of the manifest with one line bound to another definition, as a manifest of an older feature would be. */
const rebind = (manifest: Manifest, name: string, line: string, id: string): string => {
  const copy = JSON.parse(JSON.stringify(manifest)) as Manifest;
  (copy.bindings[FEATURE] as Record<string, { step: string | null }>)[line] = { step: id };
  const path = join(scratch, `${name}.json`);
  writeFileSync(path, JSON.stringify(copy), "utf8");
  return path;
};

describe("recorded bindings, end to end", () => {
  it("records the group's own definition for the shared sentence, and every worker runs it (Vitest)", async () => {
    const { manifest, journal } = await written();

    const [, whenLine] = linesOf(manifest);
    expect(linesOf(manifest)).toHaveLength(3);
    // Two definitions of the sentence exist: the root's, and the one on the group's node.
    const refunds = Object.values(manifest.steps).filter((step) => step.expression.source === "the customer asks for a refund");
    expect(refunds).toHaveLength(2);
    const groupDefinition = refunds.find((step) => step.node !== "root");
    expect(groupDefinition).toBeDefined();
    // The plan bound this feature to its own group's (the one that is not the root's).
    expect(manifest.bindings[FEATURE]?.[whenLine as string]).toEqual({ step: groupDefinition?.id });
    expect(journal).toEqual(["order placed", "express refund policy", "refund checked"]);
  });

  it("runs the definition the manifest records, not the one a worker would match: Vitest", async () => {
    const { manifest } = await written();
    const [, whenLine] = linesOf(manifest);
    const groupId = manifest.bindings[FEATURE]?.[whenLine as string]?.step;
    const rootId = Object.values(manifest.steps).find(
      (step) => step.expression.source === "the customer asks for a refund" && step.id !== groupId
    )?.id as string;
    const path = rebind(manifest, "vitest-root-refund", whenLine as string, rootId);

    const run = await autometa(["run"], { cwd: PROJECT, env: { AUTOMETA_MANIFEST: path } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(["order placed", "standard refund policy", "refund checked"]);
  });

  it("runs the definition the manifest records, not the one a worker would match: the standalone runtime", async () => {
    const { manifest } = await written();
    const [, whenLine] = linesOf(manifest);
    const groupId = manifest.bindings[FEATURE]?.[whenLine as string]?.step;
    const rootId = Object.values(manifest.steps).find(
      (step) => step.expression.source === "the customer asks for a refund" && step.id !== groupId
    )?.id as string;
    const path = rebind(manifest, "standalone-root-refund", whenLine as string, rootId);

    // Without a preflight the runtime reads the manifest the environment names, as a worker does.
    const run = await autometa(["run", "--standalone", "--no-preflight"], { cwd: PROJECT, env: { AUTOMETA_MANIFEST: path } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(["order placed", "standard refund policy", "refund checked"]);
  });

  it("with the preflight, the standalone runtime runs the plan's own choice", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(["order placed", "express refund policy", "refund checked"]);
  });

  it("fails with AM1018 when a recorded Given is now a Then, and runs nothing in its place: Vitest", async () => {
    const { manifest } = await written();
    const [, , thenLine] = linesOf(manifest);
    // The manifest was written when the last line was a Given; the feature now says Then. A Then of the same
    // sentence exists, and a worker must not quietly switch to it.
    const path = rebind(manifest, "vitest-keyword", thenLine as string, idOf(manifest, "Given", "the refund is on the account"));

    const run = await autometa(["run"], { cwd: PROJECT, env: { AUTOMETA_MANIFEST: path } });

    // One failed scenario: Vitest's own failed-test code, not a load error.
    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("AM1018");
    expect(run.output).toMatch(/is a Given step, but the step is now written with Then/u);
    expect(run.journal).not.toContain("refund set up");
    expect(run.journal).not.toContain("refund checked");
  });

  it("fails with AM1018 for the same stale manifest in the standalone runtime", async () => {
    const { manifest } = await written();
    const [, , thenLine] = linesOf(manifest);
    const path = rebind(manifest, "standalone-keyword", thenLine as string, idOf(manifest, "Given", "the refund is on the account"));

    const run = await autometa(["run", "--standalone", "--no-preflight"], { cwd: PROJECT, env: { AUTOMETA_MANIFEST: path } });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("AM1018");
    expect(run.journal).not.toContain("refund set up");
    expect(run.journal).not.toContain("refund checked");
  });
});
