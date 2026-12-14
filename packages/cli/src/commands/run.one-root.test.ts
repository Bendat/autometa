import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";
import { runFeatures } from "./run";

/**
 * A project with two step files that each call `defineSuite()`: one root per project (AM2533). Both `verify` and
 * `run --standalone` stop at the load with exit code 3, name both call sites, and print no stack.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-one-root");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts", "steps/other.steps.ts"] },
  },
});
`;

const FILES: Readonly<Record<string, string>> = {
  "autometa.config.ts": CONFIG,
  "steps/root.steps.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;
Given("the shop is open", () => undefined);
`,
  "steps/other.steps.ts": `import { defineSuite } from "@autometa/autometa";

export const other = defineSuite({});
`,
  "features/shop.feature": `Feature: Shop

  Scenario: The shop is open
    Given the shop is open
`,
};

let counter = 0;
const scaffold = (): string => {
  counter += 1;
  const dir = join(workRoot, `project-${counter}`);
  for (const [rel, content] of Object.entries(FILES)) {
    const target = join(dir, ...rel.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
};

beforeAll(() => {
  rmSync(workRoot, { recursive: true, force: true });
  mkdirSync(workRoot, { recursive: true });
});

afterAll(() => {
  rmSync(workRoot, { recursive: true, force: true });
});

describe("two roots in two files (AM2533)", () => {
  it("verify stops at the load with exit code 3, names both call sites, and prints no stack", async () => {
    const dir = scaffold();
    const { report } = await verifyProject({ cwd: dir, env: {}, allStages: true });

    expect(report.exitCode).toBe(3);
    const text = JSON.stringify(report);
    expect(text).toContain("AM2533");
    expect(text).toContain("root.steps.ts:");
    expect(text).toContain("other.steps.ts:");
    expect(text).not.toMatch(/\n\s+at\s/u);
  });

  it("run --standalone stops before anything runs, with exit code 3, naming both call sites and no stack", async () => {
    const dir = scaffold();
    const error = await runFeatures({ cwd: dir, mode: "standalone" }).then(
      () => undefined,
      (caught: unknown) => caught
    );

    expect(error).toBeDefined();
    const failure = error as { exitCode?: number; message: string };
    expect(failure.exitCode).toBe(3);
    expect(failure.message).toContain("AM2533");
    expect(failure.message).toContain("root.steps.ts:");
    expect(failure.message).toContain("other.steps.ts:");
    expect(failure.message).not.toMatch(/\n\s+at\s/u);
  });
});
