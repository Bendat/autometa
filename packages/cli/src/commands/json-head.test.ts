import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerEnvCommand } from "./env";
import { registerListCommand } from "./list";
import { registerStepsCommand } from "./steps";
import { registerVerifyCommand } from "./verify";

/**
 * One head on every command's JSON document (D-112): `steps`, `verify` and `list` run on one project, and the
 * first eight keys of what they print are the same, in the same order, with the same meaning. The scratch
 * folders sit under `packages/cli/.conformance`, below this package's `node_modules`.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "json-head");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features", "groups"],
      steps: ["suite.ts", "groups/**/node.ts", "groups/**/steps/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        "admin-api": { root: "groups/admin-api", modules: ["contract-repair"] },
        shop: { root: "groups/shop", modules: ["cart"] },
      },
    },
  },
});
`;

const files: Record<string, string> = {
  "autometa.config.ts": CONFIG,
  "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;

Given("the service is up", () => {});
Given("a user is signed in", () => {});
`,
  "groups/admin-api/node.ts": `import { root } from "../../suite";

export const adminApi = root.group("admin-api", {});
export const { Given, When } = adminApi;
`,
  "groups/admin-api/steps/admin.steps.ts": `import { Given } from "../node";

Given("an admin signs in", () => {});
Given("the audit log is empty", () => {});
`,
  "groups/admin-api/contract-repair/node.ts": `import { adminApi } from "../node";

export const contractRepair = adminApi.module("contract-repair", {});
export const { Given } = contractRepair;
`,
  "groups/admin-api/contract-repair/steps/repair.steps.ts": `import { Given } from "../node";

Given("a contract needs repair", () => {});
`,
  "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const { Given } = shop;
`,
  "groups/shop/steps/shop.steps.ts": `import { Given } from "../node";

Given("a shopper arrives", () => {});
Given("a {word} arrives", () => {});
`,
  "groups/shop/cart/node.ts": `import { shop } from "../node";

export const cart = shop.module("cart", {});
export const { Given } = cart;
`,
  "groups/shop/cart/steps/cart.steps.ts": `import { Given } from "../node";

Given("the cart has {int} items", () => {});
`,
  "groups/admin-api/contract-repair/repair.feature": `@repair
Feature: Contract repair

  Scenario: An admin repairs a contract
    Given the service is up
    And an admin signs in
    And a contract needs repair
    When the admin repairs the contract
    And a shopper arrives
`,
  "groups/shop/cart/cart.feature": `Feature: Cart

  @smoke
  Scenario: A shopper fills a cart
    Given a user is signed in
    And the cart has 2 items
    And a shopper arrives
`,
};


const HEAD_KEYS = ["schema", "autometaVersion", "ok", "exitCode", "profile", "tags", "selection", "diagnostics"];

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
  for (const [path, content] of Object.entries({ ...files, ...extra })) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

interface Document {
  readonly schema: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly profile: string | null;
  readonly tags: string | null;
  readonly selection: { readonly groups: string[]; readonly modules: string[]; readonly paths: string[] };
  readonly diagnostics: { readonly id: string; readonly code: string; readonly severity: string; readonly location?: unknown; readonly scope?: string }[];
  readonly counts?: Record<string, number>;
}

interface Result {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | undefined;
  readonly document: () => Document;
}

describe("the head of every command's JSON document", () => {
  const savedExitCode = process.exitCode;
  let out: string;
  let err: string;

  beforeEach(() => {
    out = "";
    err = "";
    process.exitCode = undefined;
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      out += `${args.map(String).join(" ")}\n`;
    });
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      err += `${args.map(String).join(" ")}\n`;
    });
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      err += `${args.map(String).join(" ")}\n`;
    });
    for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
      vi.stubEnv(key, "");
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = savedExitCode;
  });

  const run = async (root: string, command: "steps" | "verify" | "list", ...args: string[]): Promise<Result> => {
    out = "";
    err = "";
    process.exitCode = undefined;
    vi.spyOn(process, "cwd").mockReturnValue(root);
    const program = new Command().exitOverride();
    registerStepsCommand(program);
    registerVerifyCommand(program);
    registerListCommand(program);
    await program.parseAsync(["node", "autometa", command, ...args]);
    const exitCode = process.exitCode;
    return { stdout: out, stderr: err, exitCode, document: () => JSON.parse(out) as Document };
  };

  const runEnvCheck = async (root: string, ...args: string[]): Promise<Result> => {
    out = "";
    err = "";
    process.exitCode = undefined;
    vi.spyOn(process, "cwd").mockReturnValue(root);
    const program = new Command().exitOverride();
    registerEnvCommand(program);
    await program.parseAsync(["node", "autometa", "env", "check", ...args]);
    const exitCode = process.exitCode;
    return { stdout: out, stderr: err, exitCode, document: () => JSON.parse(out) as Document };
  };

  /** What identifies a finding, whichever command found it. */
  const findings = (document: Document): unknown[] =>
    document.diagnostics.map((entry) => [entry.code, entry.severity, entry.location, entry.scope]);

  it("starts steps, verify and list with the same eight keys, in the same order", async () => {
    const root = write("head");
    for (const command of ["steps", "verify", "list"] as const) {
      const result = await run(root, command, "--json");
      const document = result.document();
      expect(Object.keys(document).slice(0, 8), command).toEqual(HEAD_KEYS);
      expect(document.schema).toBe(`autometa.${command}/v1`);
      expect(document.ok, command).toBe(document.exitCode === 0);
      expect(document.exitCode, command).toBe(result.exitCode ?? 0);
      expect(document.profile).toBe("default");
      expect(document.tags).toBeNull();
      expect(Object.keys(document.selection).slice(0, 3)).toEqual(["groups", "modules", "paths"]);
      expect(result.stderr).toBe("");
    }
  });

  it("starts env check with the same eight keys, then its own fields, and agrees with verify on the selection", async () => {
    const root = write("env-check");
    const result = await runEnvCheck(root, "--json", "-g", "shop");
    const document = result.document();
    const verify = (await run(root, "verify", "--json", "-g", "shop")).document();

    expect(Object.keys(document)).toEqual([...HEAD_KEYS, "status", "files", "notices", "counts", "nodes"]);
    expect(document.schema).toBe("autometa.env-check/v1");
    expect(document.ok).toBe(true);
    expect(document.exitCode).toBe(result.exitCode ?? 0);
    expect(document.profile).toBe(verify.profile);
    expect(document.tags).toBe(verify.tags);
    expect(document.selection).toEqual({ groups: verify.selection.groups, modules: verify.selection.modules, paths: verify.selection.paths });
    expect(document.counts).toEqual({ scenarios: 1, runnable: 1, skipped: 0, failed: 0 });
    expect(result.stderr).toBe("");
  });

  it("prints the head alone for an env check that a selection error stopped", async () => {
    const result = await runEnvCheck(write("env-check-stopped"), "--json", "-g", "nope");
    const document = result.document();

    expect(result.exitCode).toBe(2);
    expect(Object.keys(document)).toEqual(HEAD_KEYS);
    expect(document).toMatchObject({ schema: "autometa.env-check/v1", ok: false, exitCode: 2, profile: null, tags: null });
    expect(document.diagnostics.slice(0, 1).map((entry) => [entry.id, entry.code, entry.severity])).toEqual([["d1", "AM1201", "error"]]);
    expect(result.stderr).toBe("");
  });

  it("gives steps and verify the same counts and the same findings for the same selection", async () => {
    const root = write("same");
    for (const selection of [[], ["-g", "shop"], ["-m", "admin-api/contract-repair"], ["-t", "@smoke"], ["groups/shop"]]) {
      const steps = (await run(root, "steps", "--json", ...selection)).document();
      const verify = (await run(root, "verify", "--json", ...selection)).document();

      const shared = ["features", "scenarios", "steps", "resolved", "undefined", "ambiguous", "outOfScope", "stepData"];
      expect(Object.keys(steps.counts ?? {}).slice(0, shared.length), selection.join(" ")).toEqual(shared);
      expect(Object.keys(verify.counts ?? {}), selection.join(" ")).toEqual(shared);
      for (const key of shared) {
        expect(steps.counts?.[key], `${selection.join(" ")} ${key}`).toBe(verify.counts?.[key]);
      }
      expect(findings(steps), selection.join(" ")).toEqual(findings(verify));
      expect(steps.selection, selection.join(" ")).toEqual({ groups: verify.selection.groups, modules: verify.selection.modules, paths: verify.selection.paths });
      expect(steps.exitCode).toBe(verify.exitCode);
      expect(steps.tags).toBe(verify.tags);
    }
  });

  it("counts what it finds as the diagnostics of the same document", async () => {
    const root = write("counts");
    const steps = (await run(root, "steps", "--json")).document();
    const codes = steps.diagnostics.map((entry) => entry.code).sort();

    expect(codes).toEqual(["AM2101", "AM2102", "AM2103"]);
    expect(steps.counts).toMatchObject({ undefined: 1, ambiguous: 1, outOfScope: 1, stepData: 0, warnings: 0 });
    expect(steps.diagnostics.map((entry) => entry.id)).toEqual(["d1", "d2", "d3"]);
    expect(steps).not.toHaveProperty("undefined");
    expect(steps).not.toHaveProperty("ambiguous");
    expect(steps).not.toHaveProperty("outOfScope");
    expect(steps).not.toHaveProperty("stepData");
    expect(steps).not.toHaveProperty("warnings");
  });

  it("prints the head for a selection error, with the error in diagnostics and nothing on stderr", async () => {
    const root = write("stopped");
    for (const command of ["steps", "list", "verify"] as const) {
      const result = await run(root, command, "--json", "-g", "nope");
      const document = result.document();

      expect(result.exitCode, command).toBe(2);
      expect(result.stderr, command).toBe("");
      expect(document, command).toMatchObject({ schema: `autometa.${command}/v1`, ok: false, exitCode: 2 });
      // `verify` also carries the empty-selection warning of its parse stage; the error is the first finding.
      expect(document.diagnostics.slice(0, 1).map((entry) => [entry.id, entry.code, entry.severity])).toEqual([["d1", "AM1201", "error"]]);
      expect(Object.keys(document).slice(0, 8), command).toEqual(HEAD_KEYS);
    }
    // A command that was stopped has none of its own fields, except that verify always has its stages.
    const steps = (await run(root, "steps", "--json", "-g", "nope")).document();
    expect(steps).toMatchObject({ profile: null, tags: null, selection: { groups: [], modules: [], paths: [] } });
    expect(Object.keys(steps)).toEqual(HEAD_KEYS);
    expect(Object.keys((await run(root, "list", "--json", "-g", "nope")).document())).toEqual(HEAD_KEYS);
  });

  it("gives a stopped document's locations relative to the project root, wherever the command runs from", async () => {
    // The project sits two folders below where the command runs, and its config throws while it loads.
    const outer = write("outer-root");
    const shop = join(outer, "apps", "shop");
    mkdirSync(shop, { recursive: true });
    writeFileSync(join(shop, "autometa.config.ts"), 'throw new Error("the config is broken");\n', "utf8");
    for (const command of ["steps", "list", "verify"] as const) {
      const document = (await run(outer, command, "--json", "-c", "apps/shop/autometa.config.ts")).document();
      const located = document.diagnostics.filter((entry) => entry.location !== undefined);
      expect(located.length, command).toBeGreaterThan(0);
      for (const entry of located) {
        expect(entry.location, command).toMatchObject({ file: "autometa.config.ts" });
      }
    }
  });

  it("prints the head for a usage error of list, and still prints nothing on stdout for a matrix", async () => {
    const root = write("usage");
    const usage = await run(root, "list", "--json", "--shards", "0");
    expect(usage.exitCode).toBe(2);
    expect(usage.stderr).toBe("");
    expect(usage.document().diagnostics.map((entry) => entry.code)).toEqual(["AM1016"]);

    const matrix = await run(root, "list", "--format", "github-matrix", "-g", "nope");
    expect(matrix.exitCode).toBe(2);
    expect(matrix.stdout).toBe("");
    expect(matrix.stderr).toContain("AM1201");

    const text = await run(root, "list", "-g", "nope");
    expect(text.exitCode).toBe(2);
    expect(text.stdout).toBe("");
    expect(text.stderr).toContain("AM1201");
  });

  it("keeps a failure of steps in text on stderr, as before", async () => {
    const root = write("text");
    const result = await run(root, "steps", "-g", "nope");

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("AM1201");
  });
});

describe("steps exits by the rule verify uses", () => {
  const savedExitCode = process.exitCode;
  let out: string;

  beforeEach(() => {
    out = "";
    process.exitCode = undefined;
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      out += `${args.map(String).join(" ")}\n`;
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
      vi.stubEnv(key, "");
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = savedExitCode;
  });

  const run = async (root: string, ...args: string[]): Promise<{ exitCode: number | undefined; document: Document }> => {
    out = "";
    process.exitCode = undefined;
    vi.spyOn(process, "cwd").mockReturnValue(root);
    const program = new Command().exitOverride();
    registerStepsCommand(program);
    await program.parseAsync(["node", "autometa", "steps", "--json", ...args]);
    return { exitCode: process.exitCode, document: JSON.parse(out) as Document };
  };

  it("exits 4 for an undefined step without --strict, and says so in the document", async () => {
    const root = write("exit-undefined");
    const { exitCode, document } = await run(root, "-m", "admin-api/contract-repair");

    expect(exitCode).toBe(4);
    expect(document).toMatchObject({ ok: false, exitCode: 4 });
    expect(document.diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([
      ["AM2101", "error"],
      ["AM2103", "error"],
    ]);
  });

  it("exits 0 when only a warning was found, and 4 for it under --strict", async () => {
    const root = write("exit-warning");
    // A glob that matches nothing selects nothing: AM1205 is a warning.
    const clean = await run(root, "features/missing-*.feature");
    expect(clean.exitCode).toBe(0);
    expect(clean.document.diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([["AM1205", "warning"]]);
    expect(clean.document).toMatchObject({ ok: true, exitCode: 0 });

    const strict = await run(root, "features/missing-*.feature", "--strict");
    expect(strict.exitCode).toBe(4);
    expect(strict.document).toMatchObject({ ok: false, exitCode: 4 });
  });
});
