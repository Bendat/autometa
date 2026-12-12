import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * The verify guide's examples are the real thing: the files in `check-your-steps.md` and in
 * `verify-your-project.md` are written to disk as they appear there, and each output block must be what
 * the command prints for them. Timings and the revision change from run to run, so both sides are
 * normalised before they are compared.
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = resolve(packageDir, "../../documentation/website/docs/getting-started");
const read = (name: string): string => readFileSync(join(docsDir, name), "utf8").replace(/\r\n/g, "\n");
const steps = read("check-your-steps.md");
const guide = read("verify-your-project.md");

/** The `title="..."` code blocks of a piece of Markdown, in order. */
const filesIn = (markdown: string): [string, string][] =>
  Array.from(markdown.matchAll(/```\w+ title="([^"]+)"\n([\s\S]*?)\n```/gu), (match): [string, string] => [match[1] as string, `${match[2]}\n`]);

/** The part of the guide under `## heading`, up to the next `## `. */
const section = (heading: string): string => {
  const start = guide.indexOf(`\n## ${heading}\n`);
  if (start === -1) throw new Error(`section not found: ${heading}`);
  const next = guide.indexOf("\n## ", start + 1);
  return guide.slice(start, next === -1 ? undefined : next);
};

/** The text, or JSON, block after the `n`th (from 1) command block that ends with `command`. */
const outputAfter = (command: string, n = 1): string => {
  let start = -1;
  for (let found = 0; found < n; found += 1) {
    start = guide.indexOf(`${command}\n\`\`\``, start + 1);
    if (start === -1) throw new Error(`command block not found: ${command} (${n})`);
  }
  const open = /```(?:text|json)\n/u.exec(guide.slice(start));
  if (!open) throw new Error(`no output block after: ${command}`);
  const from = start + open.index + open[0].length;
  return guide.slice(from, guide.indexOf("\n```", from) + 1);
};

/** A stage row's columns are padded to the width of the timing, so its spacing changes with it. */
const STAGE_ROW = /^ {2}(?:parse|resolve|bind) /u;

const normalise = (text: string): string =>
  text
    .split("\n")
    .map((line) => (STAGE_ROW.test(line) ? line.trim().replace(/\s+/gu, " ").replace(/\d+ ms/u, "<ms>") : line))
    .join("\n")
    .replace(/^rev [0-9a-f]+$/gmu, "rev <rev>")
    .replace(/"ms": \d+/gu, '"ms": 0')
    .replace(/"rev": "[0-9a-f]+"/gu, '"rev": "<rev>"')
    .replace(/"autometaVersion": "[^"]+"/gu, '"autometaVersion": "<version>"');

const scratch = join(packageDir, ".conformance", "verify-docs");
let base: string;

const materialise = (root: string, files: readonly [string, string][]): string => {
  for (const [path, content] of files) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "guide-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete env[key];
  }
  return env;
};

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

// Each case runs `verify` on a real project (and git, for `--changed`): CI runs from the repository root, whose
// default timeout of 5 s is too short on the Windows runner.
describe("the verify guide's examples are the real thing", () => {
  it("prints what the guide shows for the project with three mistakes, and for --json -g counter", async () => {
    const root = materialise(join(base, "broken"), filesIn(steps));
    const run = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(normalise(run.text)).toBe(normalise(outputAfter("pnpm exec autometa verify")));
    expect(run.report.exitCode).toBe(4);

    const json = await verifyProject({ cwd: root, env: cleanEnv(), groups: ["counter"], json: true });
    expect(normalise(`${JSON.stringify(json.report, null, 2)}\n`)).toBe(normalise(outputAfter("pnpm exec autometa verify --json -g counter")));
  }, 60_000);

  it("prints what the guide shows once the three mistakes are fixed, and for --changed after an edit", async () => {
    const root = materialise(join(base, "fixed"), filesIn(steps));
    materialise(root, filesIn(section("Fix it, and run again")));
    // The guide says to drop the twin and delete `counter.steps.ts`, which is then empty.
    rmSync(join(root, "src", "groups", "counter", "counter.steps.ts"));
    const run = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(normalise(run.text)).toBe(normalise(outputAfter("pnpm exec autometa verify", 2)));
    expect(run.report.exitCode).toBe(0);

    const repo = join(base, "changed");
    cpSync(root, repo, { recursive: true });
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "verified");
    materialise(repo, filesIn(section("Verify only what you changed")));
    const changed = await verifyProject({ cwd: repo, env: cleanEnv(), changed: true });
    expect(normalise(changed.text)).toBe(normalise(outputAfter("pnpm exec autometa verify --changed")));
  }, 60_000);

  it("prints what the guide shows for a parameter type that throws on a row, which `bind` finds in a suite tree", async () => {
    // The section shows the suite and the feature; the config and `package.json` are the project's, from the steps guide.
    const projectFiles = filesIn(steps).filter(([path]) => path === "package.json" || path === "autometa.config.ts");
    const root = materialise(join(base, "bind"), [...projectFiles, ...filesIn(section("Parameter types and `bind`"))]);
    const run = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(normalise(run.text)).toBe(normalise(outputAfter("pnpm exec autometa verify", 4)));
    expect(run.report.stages.map((stage) => stage.name)).toEqual(["parse", "resolve", "bind"]);
    expect(run.report.diagnostics.map((entry) => entry.code)).toEqual(["AM2110"]);
    expect(run.report.exitCode).toBe(4);
  }, 60_000);

  it("prints what the guide shows for a table the step does not declare, which `resolve` finds in a suite tree", async () => {
    const projectFiles = filesIn(steps).filter(([path]) => path === "package.json" || path === "autometa.config.ts");
    const root = materialise(join(base, "tables"), [...projectFiles, ...filesIn(section("Tables and doc strings"))]);
    const run = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(normalise(run.text)).toBe(normalise(outputAfter("pnpm exec autometa verify", 3)));
    expect(run.report.diagnostics.map((entry) => entry.code)).toEqual(["AM2302"]);
    expect(run.report.exitCode).toBe(4);
  }, 60_000);

  it("keeps the command lines in the guide", () => {
    for (const line of [
      "pnpm exec autometa verify\n",
      "pnpm exec autometa verify --changed\n",
      "pnpm exec autometa verify --json -g counter\n",
      "pnpm exec autometa verify --since origin/main --strict\n",
    ]) {
      expect(guide).toContain(line);
    }
  });
});
