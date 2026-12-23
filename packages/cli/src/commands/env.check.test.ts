import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ENV_CHECK_SCHEMA, type EnvCheckReport } from "../env/report";

import { checkEnv, type EnvCheckOptions } from "../env/check";
import { registerEnvCommand } from "./env";

/**
 * `autometa env check` against small projects on disk (D-118): can this machine, in this profile, run this selection?
 * The project is a cafe in miniature: a root that needs nothing, a `loyalty` group that `requires` a secret key and a
 * `gold` module that `requires` a card, and a `payments` group whose env has a required secret and a required URL and
 * no `requires`, so a missing key fails its scenarios. The scratch folders sit under `packages/cli/.conformance`,
 * below this package's `node_modules`, which holds `@autometa/suite-tree` for the files in them.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "env-check");

const CONFIG = (extra = ""): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features", "groups"],
      steps: ["suite.ts", "groups/**/node.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        loyalty: { root: "groups/loyalty", modules: ["gold"] },
        payments: { root: "groups/payments", modules: [] },
      },
    },
    ${extra}
  },
  environments: { ci: {} },
});
`;

const PROJECT: Record<string, string> = {
  "autometa.config.ts": CONFIG(),
  "suite.ts": `import { defineEnv, defineSuite, e } from "@autometa/suite-tree";

const env = defineEnv({
  ECHK_NAME: e.string().default("The Corner Cafe"),
  ECHK_LOYALTY_KEY: e.string().secret().optional(),
  ECHK_GOLD_CARD: e.string().optional(),
  ECHK_TOKEN: e.string().secret().optional(),
  ECHK_URL: e.url().optional(),
  ECHK_SIGNING: e.int().secret().optional(),
});

export const root = defineSuite({ env });
export const { Given } = root;

Given("the cafe is open", () => {});
`,
  "groups/loyalty/node.ts": `import { root } from "../../suite";

export const loyalty = root.group("loyalty", {
  env: (parent) => ({ ECHK_LOYALTY_KEY: parent.ECHK_LOYALTY_KEY.required() }),
  requires: ["ECHK_LOYALTY_KEY"],
});
export const { Given } = loyalty;
`,
  "groups/loyalty/gold/node.ts": `import { loyalty } from "../node";

export const gold = loyalty.module("gold", {
  env: (parent) => ({ ECHK_GOLD_CARD: parent.ECHK_GOLD_CARD.required() }),
  requires: ["ECHK_GOLD_CARD"],
});
export const { Given } = gold;
`,
  "groups/payments/node.ts": `import { root } from "../../suite";

export const payments = root.group("payments", {
  env: (parent) => ({
    ECHK_TOKEN: parent.ECHK_TOKEN.required(),
    ECHK_URL: parent.ECHK_URL.required(),
    ECHK_SIGNING: parent.ECHK_SIGNING.required(),
  }),
});
export const { Given } = payments;
`,
  "features/root.feature": `Feature: Opening

  Scenario: The cafe opens
    Given the cafe is open

  Scenario: The cafe opens again
    Given the cafe is open
`,
  "groups/loyalty/loyalty.feature": `Feature: Loyalty

  @loyal
  Scenario: A stamp is added
    Given the cafe is open
`,
  "groups/loyalty/gold/gold.feature": `Feature: Gold

  Scenario: A gold card is read
    Given the cafe is open
`,
  "groups/payments/payments.feature": `Feature: Payments

  @pay
  Scenario: A card is charged
    Given the cafe is open

  @pay
  Scenario Outline: A refund is made
    Given the cafe is open

    Examples:
      | amount |
      | 1      |
      | 2      |
`,
};

/** Every key the project reads, as a profile that has all of them would give them. */
const COMPLETE = {
  ECHK_LOYALTY_KEY: "loyalty-key-value",
  ECHK_GOLD_CARD: "gold-card-value",
  ECHK_TOKEN: "token-value-123456",
  ECHK_URL: "https://pay.example.test",
  ECHK_SIGNING: "4242",
};

let base: string;
let counter = 0;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

const write = (files: Record<string, string> = {}): string => {
  counter += 1;
  const root = join(base, `p${counter}`);
  for (const [path, content] of Object.entries({ ...PROJECT, ...files })) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

/** The process environment of a machine that has none of the project's keys, plus the ones given. */
const machine = (given: Record<string, string> = {}): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "CI", ...Object.keys(COMPLETE), "ECHK_NAME"]) {
    delete env[key];
  }
  return { ...env, ...given };
};

const check = async (root: string, options: Partial<EnvCheckOptions> = {}): Promise<{ report: EnvCheckReport; text: string }> => {
  const { report, text } = await checkEnv({ cwd: root, env: machine(COMPLETE), ...options });
  return { report: report as EnvCheckReport, text };
};

const statuses = (report: EnvCheckReport): Record<string, string> => Object.fromEntries(report.nodes.map((node) => [node.node, node.status]));

describe("env check: the three statuses", () => {
  it("is ok, exit 0, when every selected node's env is complete", async () => {
    const { report, text } = await check(write());

    expect(report.schema).toBe(ENV_CHECK_SCHEMA);
    expect(report.status).toBe("ok");
    expect(report.exitCode).toBe(0);
    expect(report.ok).toBe(true);
    expect(statuses(report)).toEqual({ root: "ok", loyalty: "ok", "loyalty/gold": "ok", payments: "ok" });
    // Two scenarios at the root, one in each loyalty node, one scenario and an outline of two rows in payments.
    expect(report.counts).toEqual({ scenarios: 7, runnable: 7, pending: 0, failed: 0 });
    expect(report.diagnostics).toEqual([]);
    expect(text).toContain("ok: the env of every selected node is complete (7 scenarios).");
  });

  it("is partial, exit 7, when a node's requires is not met: its scenarios are pending, as in a run, and nothing is wrong", async () => {
    const env = machine({ ...COMPLETE, ECHK_GOLD_CARD: "" });
    const { report, text } = await check(write(), { env });

    expect(report.status).toBe("partial");
    expect(report.exitCode).toBe(7);
    expect(report.ok).toBe(false);
    expect(statuses(report)).toEqual({ root: "ok", loyalty: "ok", "loyalty/gold": "pending", payments: "ok" });
    expect(report.counts).toEqual({ scenarios: 7, runnable: 6, pending: 1, failed: 0 });
    // A node the author said to skip is not a finding.
    expect(report.diagnostics).toEqual([]);
    expect(report.nodes.find((node) => node.node === "loyalty/gold")).toMatchObject({
      status: "pending",
      scenarios: 1,
      unmet: 'requires env ECHK_GOLD_CARD, which the profile "default" does not set',
    });
    expect(text).toContain("  pending  loyalty/gold");
    expect(text).toContain('requires env ECHK_GOLD_CARD, which the profile "default" does not set');
    expect(text).toContain("partial: 6 of 7 scenarios can run; 1 would be pending.");
  });

  it("is partial, exit 7, when a key is missing, and ok, exit 0, when the process gives the same key", async () => {
    const without = machine({ ...COMPLETE, ECHK_TOKEN: "" });
    const missing = await check(write(), { env: without });

    expect(missing.report.status).toBe("partial");
    expect(missing.report.exitCode).toBe(7);
    expect(statuses(missing.report).payments).toBe("failed");
    expect(missing.report.counts).toEqual({ scenarios: 7, runnable: 4, pending: 0, failed: 3 });
    expect(missing.report.diagnostics.map((entry) => [entry.code, entry.scope, entry.severity])).toEqual([["AM2524", "payments", "error"]]);
    expect(missing.report.diagnostics[0]?.message).toBe('The env of "payments" could not be resolved for the profile "default":');
    expect(missing.report.nodes.find((node) => node.node === "payments")).toMatchObject({ missing: ["ECHK_TOKEN"], invalid: [] });
    expect(missing.text).toContain("AM2524: missing: ECHK_TOKEN (no value in the process environment, and no default)");
    expect(missing.text).toContain("partial: 4 of 7 scenarios can run; 3 would fail.");

    const given = await check(write(), { env: machine(COMPLETE) });
    expect(given.report.exitCode).toBe(0);
    expect(given.report.status).toBe("ok");
  });

  it("is unavailable, exit 78, when no selected node can run, and counts pending and failed scenarios apart", async () => {
    const env = machine({ ECHK_TOKEN: "token-value-123456" });
    const { report, text } = await check(write(), { env, groups: ["loyalty", "payments"] });

    expect(statuses(report)).toEqual({ loyalty: "pending", "loyalty/gold": "pending", payments: "failed" });
    expect(report.status).toBe("unavailable");
    expect(report.exitCode).toBe(78);
    expect(report.counts).toEqual({ scenarios: 5, runnable: 0, pending: 2, failed: 3 });
    expect(text).toContain("unavailable: none of the 5 selected scenarios can run; 2 would be pending and 3 would fail.");
  });

  it("is unavailable, exit 78, when every selected node is pending", async () => {
    const { report } = await check(write(), { env: machine(), groups: ["loyalty"] });

    expect(report.status).toBe("unavailable");
    expect(report.exitCode).toBe(78);
    expect(report.counts).toEqual({ scenarios: 2, runnable: 0, pending: 2, failed: 0 });
    expect(report.diagnostics).toEqual([]);
  });

  it("leaves out the scenarios test.skipTag skips, as a run never reads a node's env for them", async () => {
    const root = write({
      "groups/loyalty/gold/gold.feature": `Feature: Gold

  @skip
  Scenario: A gold card is read
    Given the cafe is open
`,
      "groups/payments/payments.feature": `Feature: Payments

  Scenario: A card is charged
    Given the cafe is open

  Scenario Outline: A refund is made
    Given the cafe is open

    @skip
    Examples:
      | amount |
      | 1      |
`,
    });

    const { report } = await check(root, { env: machine({ ...COMPLETE, ECHK_GOLD_CARD: "" }) });

    // `gold` holds only a skipped scenario, so it is not read at all: its unmet requires says nothing about this run.
    expect(statuses(report)).toEqual({ root: "ok", loyalty: "ok", payments: "ok" });
    expect(report.status).toBe("ok");
    expect(report.counts).toEqual({ scenarios: 4, runnable: 4, pending: 0, failed: 0 });
  });

  it("counts them when test.skipTag is empty", async () => {
    const root = write({
      "autometa.config.ts": CONFIG(`test: { skipTag: "" },`),
      "groups/loyalty/gold/gold.feature": `Feature: Gold

  @skip
  Scenario: A gold card is read
    Given the cafe is open
`,
    });

    const { report } = await check(root, { env: machine({ ...COMPLETE, ECHK_GOLD_CARD: "" }) });

    expect(statuses(report)["loyalty/gold"]).toBe("pending");
  });

  it("reads requires before the env: a key that is both required and listed in requires makes the node pending, not failed", async () => {
    const { report } = await check(write(), { env: machine({ ...COMPLETE, ECHK_LOYALTY_KEY: "" }), groups: ["loyalty"] });

    expect(statuses(report)).toEqual({ loyalty: "pending", "loyalty/gold": "pending" });
    expect(report.nodes.find((node) => node.node === "loyalty/gold")?.unmet).toBe(
      '"loyalty" requires env ECHK_LOYALTY_KEY, which the profile "default" does not set'
    );
  });

  it("fails a node that requires a key the profile lacks under env.onMissing: fail, with AM2525", async () => {
    const root = write({ "autometa.config.ts": CONFIG(`env: { onMissing: "fail" },`) });
    const { report, text } = await check(root, { env: machine(), groups: ["loyalty"] });

    expect(statuses(report)).toEqual({ loyalty: "failed", "loyalty/gold": "failed" });
    expect(report.exitCode).toBe(78);
    expect(report.diagnostics.map((entry) => [entry.code, entry.scope])).toEqual([
      ["AM2525", "loyalty"],
      ["AM2525", "loyalty/gold"],
    ]);
    expect(text).toContain("AM2525: requires env ECHK_LOYALTY_KEY");
  });

  it("masks a secret's value that sits in another variable, in the text and in the JSON", async () => {
    // ECHK_TOKEN is a secret and ECHK_URL is not: a value that is wrong for the URL quotes what it was given, which is the token.
    const token = "tok-9f8e7d6c5b4a-secret";
    const env = machine({ ...COMPLETE, ECHK_TOKEN: token, ECHK_URL: token });
    const { report, text } = await check(write(), { env });

    expect(statuses(report).payments).toBe("failed");
    expect(text).toContain("invalid: ECHK_URL");
    expect(text).not.toContain(token);
    expect(JSON.stringify(report)).not.toContain(token);
  });

  it("is ok for a project whose selected nodes declare no env", async () => {
    const root = write({
      "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;

Given("the cafe is open", () => {});
`,
      "groups/loyalty/node.ts": `import { root } from "../../suite";

export const loyalty = root.group("loyalty", {});
export const { Given } = loyalty;
`,
      "groups/loyalty/gold/node.ts": `import { loyalty } from "../node";

export const gold = loyalty.module("gold", {});
export const { Given } = gold;
`,
      "groups/payments/node.ts": `import { root } from "../../suite";

export const payments = root.group("payments", {});
export const { Given } = payments;
`,
    });
    const { report } = await check(root, { env: machine() });

    expect(report.status).toBe("ok");
    expect(report.exitCode).toBe(0);
    expect(report.counts.scenarios).toBe(7);
  });
});

describe("env check: what it reads", () => {
  it("does not read a node outside the selection: -g leaves another group's missing key unreported", async () => {
    const env = machine({ ECHK_LOYALTY_KEY: "loyalty-key-value", ECHK_GOLD_CARD: "gold-card-value" });
    const all = await check(write(), { env });
    expect(statuses(all.report).payments).toBe("failed");

    const some = await check(write(), { env, groups: ["loyalty"] });
    expect(statuses(some.report)).toEqual({ loyalty: "ok", "loyalty/gold": "ok" });
    expect(some.report.exitCode).toBe(0);
    expect(some.report.diagnostics).toEqual([]);
    expect(some.report.selection.groups).toEqual(["loyalty"]);
  });

  it("does not count an outline with no Examples rows: no runner executes it, so its node is not reported", async () => {
    const root = write({
      "autometa.config.ts": CONFIG().replace("payments: { root", 'hollow: { root: "groups/hollow", modules: [] },\n        payments: { root'),
      "groups/hollow/node.ts": `import { root } from "../../suite";

export const hollow = root.group("hollow", {
  env: (parent) => ({ ECHK_TOKEN: parent.ECHK_TOKEN.required() }),
});
export const { Given } = hollow;
`,
      "groups/hollow/hollow.feature": `Feature: Hollow

  Scenario Outline: Nothing to run
    Given the cafe is open

    Examples:
      | amount |
`,
    });
    const without = machine({ ECHK_LOYALTY_KEY: "k", ECHK_GOLD_CARD: "g", ECHK_URL: "https://pay.example.test", ECHK_SIGNING: "4242", ECHK_TOKEN: "" });
    const { report } = await check(root, { env: without, groups: ["hollow"] });

    expect(report.nodes).toEqual([]);
    expect(report.counts).toEqual({ scenarios: 0, runnable: 0, pending: 0, failed: 0 });
    expect(report.exitCode).toBe(0);
    expect(report.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);

    // The rest of the project still reports what it should: the hollow group is not among the nodes, and payments is.
    const whole = await check(root, { env: without });
    expect(Object.keys(statuses(whole.report))).not.toContain("hollow");
    expect(statuses(whole.report).payments).toBe("failed");
  });

  it("counts only the scenarios the tag expression keeps, an outline once per kept row", async () => {
    const { report } = await check(write(), { env: machine(), tags: "@pay" });

    expect(report.tags).toBe("@pay");
    expect(report.nodes.map((node) => [node.node, node.scenarios])).toEqual([["payments", 3]]);
    expect(report.counts).toEqual({ scenarios: 3, runnable: 0, pending: 0, failed: 3 });
  });

  it("reads .env.<profile> for -e, and .env for every profile", async () => {
    const root = write({
      ".env": "ECHK_LOYALTY_KEY=from-the-env-file\nECHK_GOLD_CARD=gold\nECHK_URL=https://pay.example.test\nECHK_SIGNING=7\n",
      ".env.ci": "ECHK_TOKEN=a-token-from-the-ci-file\n",
    });
    const base = machine();
    const plain = await check(root, { env: base });
    expect(statuses(plain.report).payments).toBe("failed");
    expect(plain.report.files).toEqual([".env"]);
    expect(plain.report.profile).toBe("default");

    const ci = await check(root, { env: base, environment: "ci" });
    expect(ci.report.profile).toBe("ci");
    expect(ci.report.files).toEqual([".env", ".env.ci"]);
    expect(ci.report.status).toBe("ok");
    expect(ci.report.exitCode).toBe(0);
    expect(ci.text).toContain('Env for the profile "ci": .env, .env.ci, the process environment');
  });

  it("reports a value that does not parse as invalid, with where it came from, and never a secret's value", async () => {
    const root = write({ ".env": "ECHK_URL=cafe\nECHK_SIGNING=not-a-number-9f3a\nECHK_TOKEN=token-value-123456\n" });
    const { report, text } = await check(root, { env: machine({ ECHK_LOYALTY_KEY: "k", ECHK_GOLD_CARD: "g" }) });

    // The root declares every key, optional, so a bad value is the env of every node that sees it.
    expect(statuses(report)).toEqual({ root: "failed", loyalty: "failed", "loyalty/gold": "failed", payments: "failed" });
    const payments = report.nodes.find((node) => node.node === "payments");
    expect(payments?.invalid.map((entry) => entry.key).sort()).toEqual(["ECHK_SIGNING", "ECHK_URL"]);
    expect(text).toContain('AM2524: invalid: ECHK_URL: expected a URL such as http://localhost:3005, got "cafe" (from file:.env:1)');
    // A secret is described by its length, and a token that is set is never printed.
    const json = JSON.stringify(report);
    for (const output of [text, json]) {
      expect(output).not.toContain("not-a-number-9f3a");
      expect(output).not.toContain("token-value-123456");
    }
    expect(text).toContain("a value of 17 characters");
  });

  it("prints the pool's notices as note lines: a .local file skipped under CI", async () => {
    const root = write({ ".env.local": "ECHK_TOKEN=local-token-value\n" });
    const { report, text } = await check(root, { env: machine({ CI: "true" }) });

    expect(report.notices).toEqual(["Skipped .env.local: CI is set, so local override files are not read."]);
    expect(text).toContain("note: Skipped .env.local: CI is set, so local override files are not read.");
  });
});

describe("env check: what stops it", () => {
  it("is AM1005, exit 2, for a profile the config does not define", async () => {
    const { report, text } = await checkEnv({ cwd: write(), env: machine(COMPLETE), environment: "staging" });

    expect(report.exitCode).toBe(2);
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM1005"]);
    expect(report).not.toHaveProperty("status");
    expect(text).toContain("AM1005 error: Unknown environment \"staging\"");
  });

  it("is AM1207, exit 2, for a feature path that does not exist", async () => {
    const { report } = await checkEnv({ cwd: write(), env: machine(COMPLETE), paths: ["groups/nope.feature"] });

    expect(report.exitCode).toBe(2);
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM1207"]);
  });

  it("is AM1206, exit 2, for a tag expression that does not parse", async () => {
    const { report } = await checkEnv({ cwd: write(), env: machine(COMPLETE), tags: "@a and" });

    expect(report.exitCode).toBe(2);
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM1206"]);
  });

  it("is AM2524 with the file and line, exit 2, for a .env file that does not parse", async () => {
    const root = write({ ".env": 'ECHK_NAME=fine\nECHK_TOKEN="never closed\n' });
    const { report, text } = await checkEnv({ cwd: root, env: machine(COMPLETE) });

    expect(report.exitCode).toBe(2);
    expect(report.diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([["AM2524", "error"]]);
    expect(report.diagnostics[0]?.message).toMatch(/^\.env:2: /u);
    expect(text).toContain("AM2524 error: .env:2:");
  });

  // A file the process may not read cannot be exercised as root, and Windows ignores the mode bits.
  const canDenyReading = process.platform !== "win32" && process.getuid?.() !== 0;

  it.skipIf(!canDenyReading)("is AM2524 naming the file, exit 2, for a .env file that cannot be read", async () => {
    const root = write({ ".env": "ECHK_NAME=fine\n" });
    chmodSync(join(root, ".env"), 0o000);
    try {
      const { report, text } = await checkEnv({ cwd: root, env: machine(COMPLETE) });

      expect(report.exitCode).toBe(2);
      expect(report.diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([["AM2524", "error"]]);
      expect(report.diagnostics[0]?.message).toMatch(/^\.env cannot be read: EACCES/u);
      expect(text).toContain("AM2524 error: .env cannot be read");
      expect(report).not.toHaveProperty("status");
    } finally {
      chmodSync(join(root, ".env"), 0o600);
    }
  });

  it("is what verify makes of a selection with no scenarios: a warning, and ok", async () => {
    const { report } = await check(write(), { env: machine(), tags: "@nothing-has-this" });

    expect(report.status).toBe("ok");
    expect(report.exitCode).toBe(0);
    expect(report.counts.scenarios).toBe(0);
    expect(report.nodes).toEqual([]);
  });
});

describe("env check: the command", () => {
  const run = async (root: string, args: string[], env: Record<string, string> = COMPLETE): Promise<{ stdout: string; exitCode: number | undefined }> => {
    const program = new Command().exitOverride();
    registerEnvCommand(program);
    const chunks: string[] = [];
    vi.spyOn(process, "cwd").mockReturnValue(root);
    // The command reads the process environment: give it the machine this test describes.
    const before = { ...process.env };
    for (const key of Object.keys(process.env)) {
      delete process.env[key];
    }
    Object.assign(process.env, machine(env));
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    });
    vi.spyOn(console, "log").mockImplementation((text: unknown) => {
      chunks.push(`${String(text)}\n`);
    });
    try {
      await program.parseAsync(["node", "autometa", "env", "check", ...args]);
    } finally {
      for (const key of Object.keys(process.env)) {
        delete process.env[key];
      }
      Object.assign(process.env, before);
    }
    return { stdout: chunks.join(""), exitCode: process.exitCode as number | undefined };
  };

  it("prints the text and exits 0 for a complete profile", async () => {
    const { stdout, exitCode } = await run(write(), []);

    expect(stdout).toContain('Env for the profile "default": the process environment');
    expect(stdout).toMatch(/^ {2}ok {7}root {2,}2 scenarios$/mu);
    expect(stdout).toContain("ok: the env of every selected node is complete (7 scenarios).");
    expect(exitCode).toBe(0);
  });

  it("prints the autometa.env-check/v1 document with --json, with the head first, and exits 7 for a partial profile", async () => {
    const { stdout, exitCode } = await run(write(), ["--json", "-g", "loyalty", "-g", "payments"], { ECHK_LOYALTY_KEY: "k", ECHK_GOLD_CARD: "" });
    const document = JSON.parse(stdout) as EnvCheckReport;

    expect(Object.keys(document).slice(0, 8)).toEqual(["schema", "autometaVersion", "ok", "exitCode", "profile", "tags", "selection", "diagnostics"]);
    expect(Object.keys(document).slice(8)).toEqual(["status", "files", "notices", "counts", "nodes"]);
    expect(document.status).toBe("partial");
    expect(document.exitCode).toBe(exitCode);
    expect(exitCode).toBe(7);
  });

  it("prints the stopped document with --json for a profile that does not exist, and exits 2", async () => {
    const { stdout, exitCode } = await run(write(), ["--json", "-e", "staging"]);
    const document = JSON.parse(stdout) as { exitCode: number; diagnostics: { code: string }[] };

    expect(document.diagnostics.map((entry) => entry.code)).toEqual(["AM1005"]);
    expect(exitCode).toBe(2);
  });

  it("prints its help, and runs nothing, for `autometa env` alone", async () => {
    const program = new Command().exitOverride();
    registerEnvCommand(program);
    const chunks: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    });
    const error = await program.parseAsync(["node", "autometa", "env"]).then(
      () => undefined,
      (caught: unknown) => caught as { code?: string }
    );
    expect(error?.code).toBe("commander.help");
    expect(chunks.join("")).toContain("check [options] [paths...]");
  });
});
