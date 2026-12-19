import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * `autometa run --watch` as a user starts it: the supervisor, the file watcher and a fresh process for every run. The CLI under
 * test is the built one (`dist/bin.cjs`); run `pnpm --filter @autometa/cli build` after changing the source. Standard output is
 * a pipe, so the supervisor draws rule lines and no keys: what is asserted is what a run and its footer print.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
const workRoot = join(packageDir, ".conformance", "run-watch-e2e");
const project = join(workRoot, "project");

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/*.steps.ts"] } },
});
`,
  "src/suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;
`,
  "src/steps/orders.steps.ts": `import { Given } from "../suite";
import { price } from "../helpers/prices";

Given("a flat white is ordered", () => {
  void price;
});
`,
  "src/steps/bills.steps.ts": `import { Given } from "../suite";

Given("the bill is added up", () => {});
`,
  "src/helpers/prices.ts": `export const price = 350;\n`,
  "src/helpers/orphan.ts": `export const orphan = 1;\n`,
  "src/features/orders.feature": `Feature: Orders

  Scenario: A flat white is ordered
    Given a flat white is ordered
`,
  "src/features/bills.feature": `Feature: Bills

  Scenario: A bill adds up
    Given the bill is added up
`,
};

const write = (file: string, text: string): void => {
  const target = join(project, ...file.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, "utf8");
};

/** Waits until `predicate` holds for what the process has printed so far. */
const until = async (read: () => string, predicate: (text: string) => boolean, what: string, timeoutMs = 45_000): Promise<string> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = read();
    if (predicate(text)) {
      return text;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${what}. Output so far:\n${read()}`);
};

describe("autometa run --watch (built CLI)", () => {
  let child: ChildProcess | undefined;
  let output = "";

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    for (const [file, text] of Object.entries(FILES)) {
      write(file, text);
    }
  });

  afterAll(() => {
    child?.kill("SIGKILL");
    rmSync(workRoot, { recursive: true, force: true });
  });

  it("runs everything first, reruns only the features a saved file reaches, says when none, and ends with Ctrl-C", async () => {
    const env = { ...process.env, AUTOMETA_CACHE_DIR: join(project, ".cache"), NO_COLOR: "1" };
    for (const key of ["AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_ENVIRONMENT", "AUTOMETA_MANIFEST", "AUTOMETA_WATCH"]) {
      delete env[key];
    }
    const started = spawn(process.execPath, [cliBin, "run", "--standalone", "--watch"], {
      cwd: project,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = started;
    const exited = new Promise<number | null>((resolve) => started.on("close", (code) => resolve(code)));
    started.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    started.stderr?.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    const watching = (text: string): number => text.split("Watching for changes.").length - 1;

    // The first run is the whole selection.
    const first = await until(() => output, (text) => watching(text) >= 1, "the first run to end");
    expect(first).toContain("Feature: Bills");
    expect(first).toContain("Feature: Orders");
    expect(first).toContain("Total: 2");
    expect(first).not.toContain("Changed:");

    // A step file saved: the rerun is its feature, and the footer says what changed.
    const before = output.length;
    write("src/steps/bills.steps.ts", `${FILES["src/steps/bills.steps.ts"]}// saved\n`);
    const second = (await until(() => output, (text) => watching(text) >= 2, "the rerun after a step file was saved")).slice(before);
    expect(second).toContain("Feature: Bills");
    expect(second).not.toContain("Feature: Orders");
    expect(second).toContain("Total: 1");
    expect(second).toContain("Changed: src/steps/bills.steps.ts (1 feature)");
    expect(second).toMatch(/─{10,}/u);

    // A helper saved: the import graph reaches the step file that imports it.
    const beforeHelper = output.length;
    write("src/helpers/prices.ts", "export const price = 360;\n");
    const third = (await until(() => output, (text) => watching(text) >= 3, "the rerun after a helper was saved")).slice(beforeHelper);
    expect(third).toContain("Feature: Orders");
    expect(third).not.toContain("Feature: Bills");

    // A helper nothing imports: nothing to rerun.
    const beforeOrphan = output.length;
    write("src/helpers/orphan.ts", "export const orphan = 2;\n");
    const fourth = (await until(() => output, (text) => watching(text) >= 4, "the answer for a helper nothing imports")).slice(beforeOrphan);
    expect(fourth).toContain("Nothing to rerun: src/helpers/orphan.ts reaches no feature in the selection.");
    expect(fourth).not.toContain("Feature:");

    // The watch keeps its record in a folder of its own in the cache, and the cache is not watched: nothing it writes reruns.
    expect(readdirSync(join(project, ".cache", "watch"))).toHaveLength(1);

    // A file that is not a trigger does nothing.
    const beforeJson = output.length;
    write("src/data.json", "{}\n");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(output.slice(beforeJson)).toBe("");

    // Windows has no SIGINT to send a process: `kill` ends it at once, so only a console's Ctrl-C reaches the handler there.
    started.kill(process.platform === "win32" ? undefined : "SIGINT");
    const code = await exited;
    if (process.platform !== "win32") {
      expect(code).toBe(130);
      // Ending the watch removes its folder.
      expect(existsSync(join(project, ".cache", "watch")) ? readdirSync(join(project, ".cache", "watch")) : []).toEqual([]);
    }
  }, 120_000);
});
