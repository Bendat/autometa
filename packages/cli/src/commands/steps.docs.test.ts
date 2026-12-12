import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { exitCodeFor, formatStepsText, stepsDocument } from "../steps/report";
import { cliVersion } from "../version";

import { stepsProject } from "./steps";

/**
 * The guide's example is the real thing: the files in `check-your-steps.md` are written to disk as
 * they appear there, and the output blocks must be what the command prints for them.
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = resolve(packageDir, "../../documentation/website/docs");
/** Windows can check files out with `\r\n`; the blocks are compared with `\n`. */
const guide = readFileSync(join(docsDir, "getting-started/check-your-steps.md"), "utf8").replace(/\r\n/g, "\n");

/** The text of the `text` or `json` block that follows the command block ending with `marker`. */
const outputAfter = (marker: string): string => {
  const start = guide.indexOf(marker);
  if (start === -1) throw new Error(`marker not found: ${marker}`);
  const open = /```(?:text|json)\n/u.exec(guide.slice(start));
  if (!open) throw new Error(`no output block after: ${marker}`);
  const from = start + open.index + open[0].length;
  return guide.slice(from, guide.indexOf("\n```", from) + 1);
};

/** The version changes with every release; the guide's document shows whichever one it was written with. */
const normalise = (text: string): string => text.replace(/"autometaVersion": "[^"]+"/gu, '"autometaVersion": "<version>"');

const scratch = join(packageDir, ".conformance", "steps-docs");
let root: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  root = mkdtempSync(join(scratch, "guide-"));
  for (const match of guide.matchAll(/```\w+ title="([^"]+)"\n([\s\S]*?)\n```/gu)) {
    const target = join(root, ...(match[1] as string).split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${match[2]}\n`, "utf8");
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete env[key];
  }
  return env;
};

describe("the steps guide's example is the real thing", () => {
  it("prints what the guide shows for the whole project, and fails under --strict", async () => {
    const report = await stepsProject({ cwd: root, env: cleanEnv() });
    expect(formatStepsText(report)).toBe(`${outputAfter("pnpm exec autometa steps\n```")}`);
    // An undefined step is an error: the exit code is 4 with or without --strict.
    expect(exitCodeFor(report, false)).toBe(4);
    expect(exitCodeFor(report, true)).toBe(4);
  });

  it("prints what the guide shows for one group", async () => {
    const report = await stepsProject({ cwd: root, env: cleanEnv(), groups: ["counter"] });
    expect(formatStepsText(report)).toBe(`${outputAfter("pnpm exec autometa steps -g counter\n```")}`);
  });

  it("prints the JSON the guide shows for a folder", async () => {
    const report = await stepsProject({ cwd: root, env: cleanEnv(), paths: ["src/groups/counter/tabs"] });
    const document = `${JSON.stringify(stepsDocument(report, { strict: false, version: cliVersion }), null, 2)}\n`;
    expect(normalise(document)).toBe(normalise(outputAfter("pnpm exec autometa steps --json src/groups/counter/tabs\n```")));
  });

  it("runs the other commands the guide lists", async () => {
    const env = cleanEnv();
    expect((await stepsProject({ cwd: root, env, tags: "@smoke" })).counts.scenarios).toBe(1);
    expect((await stepsProject({ cwd: root, env, paths: ["src/groups/back-office"] })).counts.undefined).toBe(1);
    expect((await stepsProject({ cwd: root, env, modules: ["back-office/stock-take"] })).counts.undefined).toBe(1);
  });

  it("keeps the command lines in the guide", () => {
    for (const line of [
      "pnpm exec autometa steps\n",
      "pnpm exec autometa steps -g counter\n",
      "pnpm exec autometa steps -t @smoke\n",
      "pnpm exec autometa steps src/groups/back-office\n",
      "pnpm exec autometa steps -m back-office/stock-take\n",
      "pnpm exec autometa steps --strict\n",
      "pnpm exec autometa steps --json src/groups/counter/tabs\n",
    ]) {
      expect(guide).toContain(line);
    }
  });
});
