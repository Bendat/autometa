import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { VerifyReport } from "../verify/types";

import { verifyProject } from "./verify";

/**
 * `autometa verify` and the quarantine file (D-128, D-130): the codes AM7001 to AM7004 and the plan's AM2402, with the exit
 * codes of the decision. The scratch folders sit under `packages/cli/.conformance`, below this package's `node_modules`.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-quarantine");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/*.steps.ts"] } },
});
`;

const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then } = root;
`;

const STEPS = `import { Given } from "./suite";

Given("a card", () => {});
Given("a {word} method", () => {});
`;

const PAY = `Feature: Pay

  @id:pay-1
  Scenario: Pay by card
    Given a card

  Rule: Vouchers
    Scenario Outline: Pay with <method>
      Given a <method> method

      Examples:
        | method  |
        | voucher |
        | card    |
`;

const PROJECT: Record<string, string> = {
  "autometa.config.ts": CONFIG,
  "steps/suite.ts": SUITE,
  "steps/pay.steps.ts": STEPS,
  "features/pay.feature": PAY,
};

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (name: string, extra: Record<string, string> = {}): string => {
  const root = join(base, name);
  for (const [path, content] of Object.entries({ ...PROJECT, ...extra })) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

const env = (): NodeJS.ProcessEnv => {
  const clean = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete clean[key];
  }
  return clean;
};

const base_ = { reason: "The card service answers 500", owner: "payments-team", since: "2026-12-01" };
const quarantine = (...entries: Record<string, unknown>[]): Record<string, string> => ({
  "autometa.quarantine.json": JSON.stringify({ version: 1, entries }),
});

const codes = (report: VerifyReport): string[] => report.diagnostics.map((entry) => entry.code);

describe("verify: the quarantine file", () => {
  it("is quiet when every entry holds", async () => {
    const root = write("holds", quarantine({ ...base_, id: "pay-1" }, { ...base_, feature: "features/pay.feature", rule: "Vouchers", scenario: "Pay with <method>", example: { method: "voucher" } }));
    const { report } = await verifyProject({ cwd: root, env: env(), allStages: true });
    expect(report.diagnostics).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  it("is quiet for a project with no file", async () => {
    const { report } = await verifyProject({ cwd: write("absent"), env: env() });
    expect(report.diagnostics).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  it("reports an entry that expired as AM7002, exit 4, on the file with the entry's index", async () => {
    const root = write("expired", quarantine({ ...base_, id: "pay-1" }, { ...base_, id: "pay-1", expires: "2026-12-02" }));
    const { report, text } = await verifyProject({ cwd: root, env: env() });
    // The second entry expired and the first holds, so only the expired one is reported.
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: "AM7002",
        severity: "error",
        stage: "resolve",
        location: { file: "autometa.quarantine.json" },
        details: expect.objectContaining({ entry: 1 }),
      }),
    ]);
    expect(report.exitCode).toBe(4);
    expect(report.ok).toBe(false);
    expect(report.stages.find((stage) => stage.name === "resolve")).toMatchObject({ ok: false });
    expect(text).toContain("AM7002");
    expect(text).toContain("entries[1]");
  });

  it("reports an entry that matches no scenario as AM7003, a warning: exit 0, and 4 under --strict", async () => {
    const root = write("unmatched", quarantine({ ...base_, feature: "features/pay.feature", scenario: "Pay by cheque" }));
    const lax = await verifyProject({ cwd: root, env: env() });
    expect(lax.report.diagnostics).toEqual([
      expect.objectContaining({ code: "AM7003", severity: "warning", location: { file: "autometa.quarantine.json" }, details: expect.objectContaining({ entry: 0 }) }),
    ]);
    expect(lax.report.exitCode).toBe(0);
    expect(lax.report.ok).toBe(true);

    const strict = await verifyProject({ cwd: root, env: env(), strict: true });
    expect(codes(strict.report)).toEqual(["AM7003"]);
    expect(strict.report.exitCode).toBe(4);
  });

  it("finds an entry for a scenario the selection leaves out: the whole project is checked", async () => {
    const root = write("selection", quarantine({ ...base_, feature: "features/gone.feature", scenario: "Gone" }));
    const { report } = await verifyProject({ cwd: root, env: env(), tags: "@no-such-tag" });
    expect(codes(report)).toContain("AM7003");
  });

  it("reports an entry that matches more than one scenario, and two entries for one scenario, as AM7004, exit 4", async () => {
    const twice = write(
      "ambiguous-twice",
      quarantine({ ...base_, feature: "features/pay.feature", scenario: "Pay by card" }, { ...base_, id: "pay-1" })
    );
    const { report } = await verifyProject({ cwd: twice, env: env() });
    expect(report.diagnostics.map((entry) => [entry.code, entry.severity, entry.details?.entry])).toEqual([
      ["AM7004", "error", 0],
      ["AM7004", "error", 1],
    ]);
    expect(report.exitCode).toBe(4);

    const several = write(
      "ambiguous-many",
      {
        ...quarantine({ ...base_, id: "dup" }),
        "features/more.feature": "@id:dup\nFeature: More\n\n  Scenario: One\n    Given a card\n\n  Scenario: Two\n    Given a card\n",
      }
    );
    expect(codes((await verifyProject({ cwd: several, env: env() })).report)).toEqual([
      "AM7004",
      // A feature's @id: tag is on each of its scenarios, which is a duplicate in itself.
      "AM2115",
    ]);
  });

  it.each([
    ["not JSON", "{ nope", ["AM7001"]],
    ["an unknown key", JSON.stringify({ version: 1, entries: [{ ...base_, id: "pay-1", mode: "skip" }] }), ["AM7001"]],
    ["a missing owner", JSON.stringify({ version: 1, entries: [{ reason: "r", since: "2026-12-01", id: "pay-1" }] }), ["AM7001"]],
    ["a date in the future", JSON.stringify({ version: 1, entries: [{ ...base_, since: "2999-01-01", id: "pay-1" }] }), ["AM7001"]],
  ])("stops with AM7001, exit 2, for a file with %s, and blocks the later stages", async (_name, text, expected) => {
    const root = write(`invalid-${_name.replace(/\W+/gu, "-")}`, { "autometa.quarantine.json": text });
    const { report } = await verifyProject({ cwd: root, env: env(), allStages: true });
    expect(codes(report)).toEqual(expected);
    expect(report.exitCode).toBe(2);
    expect(report.diagnostics[0]).toMatchObject({ severity: "error", location: { file: "autometa.quarantine.json" } });
    expect(report.stages.map((stage) => ("skipped" in stage ? "skipped" : stage.ok ? "ok" : "failed"))).toEqual(["failed", "skipped", "skipped"]);
  });

  it("gives the entry's index in details for AM7001 about one entry", async () => {
    const root = write("invalid-index", {
      "autometa.quarantine.json": JSON.stringify({ version: 1, entries: [{ ...base_, id: "pay-1" }, { ...base_, since: "soon", id: "pay-1" }] }),
    });
    const { report } = await verifyProject({ cwd: root, env: env() });
    expect(report.diagnostics).toEqual([expect.objectContaining({ code: "AM7001", details: expect.objectContaining({ entry: 1 }) })]);
  });
});

describe("verify: a tag that does nothing since 1.0 (AM2402)", () => {
  const TAGGED = `@failing
Feature: Pay

  Scenario: Pay by card
    Given a card
`;

  it("warns, with the entry to write, exit 0, and exit 4 under --strict", async () => {
    const root = write("tag", { "features/pay.feature": TAGGED });
    const lax = await verifyProject({ cwd: root, env: env() });
    expect(lax.report.diagnostics).toEqual([
      expect.objectContaining({ code: "AM2402", severity: "warning", stage: "resolve", location: { file: "features/pay.feature", line: 2 } }),
    ]);
    expect(lax.report.diagnostics[0]?.message).toContain("does nothing since 1.0");
    expect(lax.report.exitCode).toBe(0);
    expect(lax.text).toContain("autometa.quarantine.json");

    const strict = await verifyProject({ cwd: root, env: env(), strict: true });
    expect(strict.report.exitCode).toBe(4);
  });
});

describe("verify --changed: the quarantine file is a project-wide input", () => {
  const git = (cwd: string, ...args: string[]): void => {
    execFileSync("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Docs",
        GIT_AUTHOR_EMAIL: "docs@example.com",
        GIT_COMMITTER_NAME: "Docs",
        GIT_COMMITTER_EMAIL: "docs@example.com",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_CONFIG_SYSTEM: process.platform === "win32" ? "NUL" : "/dev/null",
      },
    });
  };

  it("fails with exit 4 when only the quarantine file changed and an entry in it has expired", async () => {
    const root = write("changed-only", quarantine({ ...base_, id: "pay-1" }));
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "verified");
    writeFileSync(join(root, "autometa.quarantine.json"), JSON.stringify({ version: 1, entries: [{ ...base_, id: "pay-1", expires: "2026-12-02" }] }), "utf8");

    const { report, text } = await verifyProject({ cwd: root, env: env(), changed: true });

    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM7002"]);
    expect(report.exitCode).toBe(4);
    expect(text).toContain("autometa.quarantine.json applies to every feature");
  }, 60_000);
});
