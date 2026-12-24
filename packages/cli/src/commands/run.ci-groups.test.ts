/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures, type RunCommandOptions } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-ci-groups");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_WORKERS",
  "AUTOMETA_CACHE_DIR",
  "GITHUB_ACTIONS",
  "GITHUB_WORKSPACE",
  "GITLAB_CI",
  "TF_BUILD",
  "CI_GROUPS_TOKEN",
];

const feature = (name: string): string => `Feature: ${name}
  Scenario: ${name} passes
    Given ${name} logs twice

  Scenario: ${name} fails
    Given ${name} fails with the token
`;

/** `autometa run` in CI: passed scenarios are folded into log groups, a failed one is left open (D-223). */
describe("CI log groups in a standalone run", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of environmentKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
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

  const scaffold = (reporting = ""): void => {
    const files: Record<string, string> = {
      "package.json": `{ "name": "ci-groups-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { roots: { features: ["features"], steps: ["src/steps.ts"] }${reporting} },
});
`,
      "src/steps.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
const { Given } = root;

for (const name of ["alpha", "beta", "gamma"]) {
  Given(name + " logs twice", async () => {
    console.log(name + " first");
    await new Promise((resolve) => setTimeout(resolve, 20));
    console.log(name + " second");
  });
  Given(name + " fails with the token", () => {
    throw new Error("refused " + process.env.CI_GROUPS_TOKEN);
  });
}
`,
      "features/alpha.feature": feature("alpha"),
      "features/beta.feature": feature("beta"),
      "features/gamma.feature": feature("gamma"),
    };
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
  };

  const run = async (options: RunCommandOptions = {}): Promise<string[]> => {
    const lines: string[] = [];
    await runFeatures({
      cwd: dir,
      mode: "standalone",
      write: (line) => lines.push(stripVTControlCharacters(line).replace(/\(\d+(?:\.\d+)? (?:ms|s)\)/gu, "(t)")),
      ...options,
    });
    return lines;
  };

  /** The lines of each group, by its title. Fails if a group is opened inside another, or is not closed. */
  const groups = (lines: readonly string[]): Map<string, string[]> => {
    const found = new Map<string, string[]>();
    let open: string[] | undefined;
    for (const line of lines) {
      if (line.startsWith("::group::")) {
        expect(open).toBeUndefined();
        open = [];
        found.set(line.slice("::group::".length), open);
      } else if (line === "::endgroup::") {
        expect(open).toBeDefined();
        open = undefined;
      } else {
        open?.push(line);
      }
    }
    expect(open).toBeUndefined();
    return found;
  };

  const commands = (lines: readonly string[]): string[] => lines.filter((line) => line.startsWith("::"));

  it("writes the same lines with `off` as outside CI", async () => {
    scaffold();
    const plain = await run();
    process.env.GITHUB_ACTIONS = "true";
    expect(await run({ ciGroups: "off" })).toEqual(plain);
    expect(commands(plain)).toEqual([]);
    const folded = await run();
    expect(folded.filter((line) => !line.startsWith("::"))).toEqual(plain);
  });

  it("reads reporting.ciGroups, and the option wins over it", async () => {
    scaffold(`, reporting: { ciGroups: "azure" }`);
    expect((await run()).some((line) => line.startsWith("##[group]"))).toBe(true);
    expect(commands(await run({ ciGroups: "github" })).length).toBeGreaterThan(0);
  });

  it.each([1, 3])("keeps a scenario's lines inside its own group with %i worker(s)", async (workers) => {
    expect(existsSync(join(packageDir, "dist", "worker.cjs")), "build @autometa/cli first").toBe(true);
    scaffold();
    process.env.GITHUB_ACTIONS = "true";
    process.env.GITHUB_WORKSPACE = dir;
    process.env.CI_GROUPS_TOKEN = "s3cr3t-value-123";
    const lines = await run({ workers });
    const found = groups(lines);
    expect([...found.keys()]).toEqual(["alpha", "beta", "gamma"].map((name) => `✓ ${name} › ${name} passes (t)`));
    for (const name of ["alpha", "beta", "gamma"]) {
      const body = found.get(`✓ ${name} › ${name} passes (t)`)?.join("\n") ?? "";
      expect(body).toContain(`${name} first`);
      expect(body).toContain(`${name} second`);
    }
    const annotations = lines.filter((line) => line.startsWith("::error "));
    expect(annotations).toHaveLength(3);
    expect(annotations[0]).toMatch(/^::error file=features\/alpha\.feature,line=6,title=alpha › alpha fails::Error: refused /u);
    expect(lines.join("\n")).not.toContain("s3cr3t-value-123");
  });

  it("folds in the built command under GITHUB_ACTIONS=true, and --ci-groups off stops it", async () => {
    const bin = join(packageDir, "dist", "bin.cjs");
    expect(existsSync(bin), "build @autometa/cli first").toBe(true);
    scaffold();
    const autometa = (args: readonly string[]): Promise<string> =>
      new Promise((resolve) => {
        execFile(
          process.execPath,
          [bin, "run", "--standalone", ...args],
          { cwd: dir, env: { ...process.env, GITHUB_ACTIONS: "true", NO_COLOR: "1" } },
          (_error, stdout, stderr) => resolve(`${stdout}${stderr}`)
        );
      });
    const folded = await autometa([]);
    expect(folded).toContain("::group::✓ alpha › alpha passes");
    expect(folded).toContain("::error file=features/alpha.feature,line=6,");
    expect(await autometa(["--ci-groups", "off"])).not.toContain("::group::");
    expect(await autometa(["--ci-groups", "jenkins"])).toContain("--ci-groups");
  });
});
