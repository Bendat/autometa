import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-reporting");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "PROBE_MISSING",
  "CAFE_API_TOKEN",
  "CAFE_RELAY_ADDRESS",
  "CAFE_RELAY_UNSET",
];

/**
 * What `autometa run --standalone` prints for a suite-tree project and how it counts the scenarios:
 * where each scenario is filed, what a failure shows, and how a skipped scenario is reported. The
 * project is written to a scratch folder and run in this process, the way `run.groups-modules.test.ts` does.
 */
describe("the standalone reporter on a suite-tree project", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    printed = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const scaffold = (files: Record<string, string>): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: { gated: { root: "src/groups/gated", modules: [] } },
    },
  },
});
`,
      "src/suite.ts": `import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({ env: defineEnv({ PROBE_MISSING: e.string().optional() }) });
root.Given("a step that passes", () => undefined);
root.Given("a step that fails", () => {
  throw new Error("the apples ran out");
});
root.Given("a step that skips itself", ({ skip }: { skip: (reason: string) => never }) => {
  skip("not today");
});
`,
      "src/groups/gated/node.ts": `import { root } from "../../suite";

// PROBE_MISSING is never set, so every scenario of the group is skipped before it starts.
export const gated = root.group("gated", { requires: ["PROBE_MISSING"] });
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  /** The lines the reporter printed for scenarios, without the timings. */
  const outline = (): string[] =>
    printed
      .flatMap((entry) => entry.split("\n"))
      .map((line) => line.replace(/ \(\d+(\.\d+)? (ms|s)\)$/u, "").trimEnd())
      .filter((line) => line.length > 0);

  it("files each scenario under its own feature and shows the failure of the one that failed", async () => {
    scaffold({
      "src/features/apples.feature": `Feature: Apples
  Scenario: count
    Given a step that fails
`,
      "src/features/pears.feature": `Feature: Pears
  Scenario: count
    Given a step that passes
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.success).toBe(false);
    expect([summary.total, summary.passed, summary.failed]).toEqual([2, 1, 1]);
    const lines = outline();
    const apples = lines.indexOf("Feature: Apples");
    const pears = lines.indexOf("Feature: Pears");
    expect(apples).toBeGreaterThanOrEqual(0);
    expect(pears).toBeGreaterThan(apples);
    expect(lines[apples + 1]).toBe("  ✗ Scenario: count");
    expect(lines.slice(apples, pears).join("\n")).toContain("the apples ran out");
    expect(lines[pears + 1]).toBe("  ✓ Scenario: count");
  }, 60_000);

  it("reports a scenario that skips itself, and one whose group requires a missing variable, as pending with the reason", async () => {
    scaffold({
      "src/features/day.feature": `Feature: The day
  Scenario: runs
    Given a step that passes

  Scenario: skips itself
    Given a step that skips itself
`,
      "src/groups/gated/gated.feature": `Feature: A gated group
  Scenario: first gated scenario
    Given a step that passes

  Scenario: second gated scenario
    Given a step that passes
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed, summary.skipped, summary.pending]).toEqual([4, 1, 0, 0, 3]);
    // Nothing failed, so a run with only passed and pending scenarios succeeds (exit code 0, D-33).
    expect(summary.success).toBe(true);
    expect(summary.scenarios.filter((s) => s.status === "pending").map((s) => [s.name, s.reason])).toEqual([
      ["skips itself", "not today"],
      ["first gated scenario", expect.stringContaining("PROBE_MISSING")],
      ["second gated scenario", expect.stringContaining("PROBE_MISSING")],
    ]);
    const lines = outline();
    const day = lines.indexOf("Feature: The day");
    expect(lines.slice(day, day + 5)).toEqual([
      "Feature: The day",
      "  ✓ Scenario: runs",
      "  ◌ Scenario: skips itself (pending: not today)",
      "    ○ Given a step that skips itself",
      "Feature: A gated group",
    ]);
    expect(lines.join("\n")).not.toMatch(/✓ Scenario: (first|second) gated scenario/u);
    expect(lines.at(-1)).toMatch(/Total: 4 \| Passed: 1 \| Pending: 3/u);
  }, 60_000);

  it("keeps two features without a name apart, each under a heading that says so", async () => {
    scaffold({
      "src/features/first.feature": `Feature:
  Scenario: count
    Given a step that passes
`,
      "src/features/second.feature": `Feature:
  Scenario: count
    Given a step that fails
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed]).toEqual([2, 1, 1]);
    const lines = outline();
    const first = lines.indexOf("Feature: (unnamed)");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(lines[first + 1]).toBe("  ✓ Scenario: count");
    const second = lines.indexOf("Feature: (unnamed)", first + 1);
    expect(second).toBeGreaterThan(first);
    expect(lines[second + 1]).toBe("  ✗ Scenario: count");
    expect(lines.slice(second).join("\n")).toContain("the apples ran out");
  }, 60_000);

  it("masks a secret-looking process variable in a failure on the console, without --format messages (D-96 item 1)", async () => {
    // Computed key: the synthetic name ends in _TOKEN so the fallback masks it, and the variable is not declared in turbo.json.
    const TOKEN_KEY = "CAFE_API_TOKEN";
    process.env[TOKEN_KEY] = "tok-live-console-0001";
    scaffold({
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that leaks the token", () => {
  throw new Error("the till rejected " + process.env.CAFE_API_TOKEN);
});
`,
      "src/features/leak.feature": `Feature: Leak
  Scenario: count
    Given a step that leaks the token
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    const text = printed.join("\n");
    expect(text).toContain("the till rejected ‹CAFE_API_TOKEN›");
    expect(text).not.toContain("tok-live-console-0001");
  }, 60_000);

  it("masks a variable listed in reporting.redact even though its name does not look secret (D-96 item 3)", async () => {
    // Computed key, as above: the name has no secret-looking part, so only reporting.redact can mask it.
    const RELAY_KEY = "CAFE_RELAY_ADDRESS";
    process.env[RELAY_KEY] = "relay-7f3a-in-the-city";
    scaffold({
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: { gated: { root: "src/groups/gated", modules: [] } },
    },
    reporting: { redact: ["CAFE_RELAY_ADDRESS", "CAFE_RELAY_UNSET"] },
  },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that dials the relay", () => {
  throw new Error("could not dial " + process.env.CAFE_RELAY_ADDRESS);
});
`,
      "src/features/relay.feature": `Feature: Relay
  Scenario: dial
    Given a step that dials the relay
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    const text = printed.join("\n");
    expect(text).toContain("could not dial ‹CAFE_RELAY_ADDRESS›");
    expect(text).not.toContain("relay-7f3a-in-the-city");
  }, 60_000);

  /** A project whose one step fails with a relay address, and whose config lists that name in reporting.redact. */
  const relayProject = (environments: boolean): Record<string, string> => {
    const profileLine = environments ? "  environments: { ci: {} },\n" : "";
    return {
    "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
${profileLine}  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: { gated: { root: "src/groups/gated", modules: [] } },
    },
    reporting: { redact: ["CAFE_RELAY_ADDRESS"] },
  },
});
`,
    "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that dials the relay", () => {
  // Built at run time: the failure's code excerpt prints this line of source, and the value must only appear in the message.
  throw new Error("could not dial " + ["relay", "file", "cli", "0001"].join("-"));
});
`,
    "src/features/relay.feature": `Feature: Relay
  Scenario: dial
    Given a step that dials the relay
`,
    };
  };

  it("masks a name set only in a .env file of the project, with no process variable (D-96 item 3)", async () => {
    scaffold(relayProject(false));
    writeFileSync(join(dir, ".env"), "CAFE_RELAY_ADDRESS=relay-file-cli-0001\n", "utf8");
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    const text = printed.join("\n");
    expect(text).toContain("could not dial ‹CAFE_RELAY_ADDRESS›");
    expect(text).not.toContain("relay-file-cli-0001");
  }, 60_000);

  it("masks a name set only in .env.<profile> when that profile is run with -e (D-96 item 3)", async () => {
    scaffold(relayProject(true));
    writeFileSync(join(dir, ".env"), "", "utf8");
    writeFileSync(join(dir, ".env.ci"), "CAFE_RELAY_ADDRESS=relay-file-cli-0001\n", "utf8");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", environment: "ci" });

    expect(summary.failed).toBe(1);
    const text = printed.join("\n");
    expect(text).toContain("could not dial ‹CAFE_RELAY_ADDRESS›");
    expect(text).not.toContain("relay-file-cli-0001");
  }, 60_000);

  it("runs a feature's Before hooks from the root down to a submodule three levels down, and its After hooks the other way (D-100 6.6)", async () => {
    const note = `(globalThis as unknown as { journal: string[] }).journal.push`;
    const hooksFor = (label: string, nodeName: string) =>
      `${nodeName}.Before(() => { ${note}("${label} before"); });\n${nodeName}.After(() => { ${note}("${label} after"); });\n`;
    scaffold({
      // The scaffold's gated group is left out of this project: it has nothing to do with the hooks.
      "src/groups/gated/node.ts": "export {};\n",
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: { shop: { root: "src/groups/shop", modules: [{ name: "billing", submodules: ["refunds"] }] } },
    },
  },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, Before, After } = root;
root.Given("the shop is open", () => undefined);
${hooksFor("root", "root")}`,
      "src/groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const billing = shop.module("billing", {});
export const refunds = billing.module("refunds", {});
${hooksFor("shop", "shop")}${hooksFor("billing", "billing")}${hooksFor("refunds", "refunds")}`,
      "src/groups/shop/billing/refunds/refund.feature": `Feature: Refunds
  Scenario: A refund
    Given the shop is open
`,
    });
    (globalThis as unknown as { journal: string[] }).journal = [];
    try {
      const summary = await runFeatures({ cwd: dir, mode: "standalone" });
      expect([summary.total, summary.passed]).toEqual([1, 1]);
      const journal = (globalThis as unknown as { journal: string[] }).journal;
      expect(journal).toEqual([
        "root before",
        "shop before",
        "billing before",
        "refunds before",
        "refunds after",
        "billing after",
        "shop after",
        "root after",
      ]);
    } finally {
      delete (globalThis as unknown as { journal?: string[] }).journal;
    }
  }, 60_000);
});
