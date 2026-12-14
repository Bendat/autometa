import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-dialects");

const SEEN_KEY = "__autometaDialectsSeen";

/**
 * A feature written in another Gherkin dialect (`# language: pt`) on a suite-tree project, run by the
 * standalone runtime: its keywords are matched to Given, When and Then definitions by the role the parser
 * gives them, and And, But and `*` in any language take any definition.
 */
describe("a feature in another Gherkin dialect, run by the standalone runtime", () => {
  let dir = "";
  let counter = 0;
  let seen: string[] = [];
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });
  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env["AUTOMETA_CACHE_DIR"] = join(dir, ".cache");
    seen = [];
    (globalThis as Record<string, unknown>)[SEEN_KEY] = seen;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>)[SEEN_KEY];
    if (savedCache === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = savedCache;
    }
  });

  const scaffold = (feature: string): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

const seen = (globalThis as Record<string, any>)["${SEEN_KEY}"] as string[];

export const root = defineSuite({});

root.Given("the counter is open", () => {
  seen.push("given");
});
root.When("I add {int}", (amount) => {
  seen.push("when " + amount);
});
root.Then("the total is {int}", (total) => {
  seen.push("then " + total);
});
`,
      "src/features/counter.feature": feature,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  it("runs Portuguese keywords, with E, Mas and * taking any definition", async () => {
    scaffold(`# language: pt
Funcionalidade: Contador

  Cenário: Somar
    Dado the counter is open
    Quando I add 2
    E I add 3
    Então the total is 5
    Mas the total is 5
    * the total is 5
`);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed]).toEqual([1, 1, 0]);
    expect(seen).toEqual(["given", "when 2", "when 3", "then 5", "then 5", "then 5"]);
  }, 60_000);

  it("runs a German outline", async () => {
    scaffold(`# language: de
Funktionalität: Zähler

  Szenariogrundriss: Addieren
    Angenommen the counter is open
    Wenn I add <n>
    Dann the total is <n>

    Beispiele:
      | n |
      | 1 |
      | 4 |
`);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed]).toEqual([2, 2, 0]);
    expect(seen).toEqual(["given", "when 1", "then 1", "given", "when 4", "then 4"]);
  }, 60_000);

  it("still holds a step to its own kind of definition: a Quando does not run a Given", async () => {
    scaffold(`# language: pt
Funcionalidade: Contador

  Cenário: Trocado
    Quando the counter is open
`);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    expect(seen).toEqual([]);
  }, 60_000);
});
