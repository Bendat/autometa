/**
 * Playbook: a native runner is given feature files whose names hold regular-expression characters.
 *
 * Jest and Playwright read the file filters they get as regular expressions, and the CLI starts them
 * without a shell, so a filter such as `case+1.feature` or `case(2)+x.feature` reaches the runner as
 * exactly the anchored expression `autometa run` wrote. These tests run a real Jest through the
 * built CLI in `examples/jest-functions` and check that only the named file runs.
 */
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { EXAMPLE_ROOT, autometa } from "./support/autometa-cli";

const JEST_EXAMPLE = resolve(EXAMPLE_ROOT, "..", "jest-functions");
const scratch = mkdtempSync(join(tmpdir(), "autometa-jest-link-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const runJest = (file: string, cwd: string) =>
  // The preflight imports the example's step files with jiti, which this example's Jest-only imports do not survive.
  autometa(["run", "--no-preflight", file], { cwd, timeoutMs: 170_000 });

describe("autometa run with Jest and a file name that holds regular-expression characters", () => {
  it("runs features/regex-names/case+1.feature and nothing else", async () => {
    const run = await runJest("features/regex-names/case+1.feature", JEST_EXAMPLE);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("case+1.feature");
    expect(run.output).toMatch(/Tests:\s+1 passed, 1 total/u);
    expect(run.output).not.toContain("case1.feature");
    expect(run.output).not.toContain("case(2)+x.feature");
  });

  it("runs a file with parentheses and a plus sign, written as the glob-escaped name `autometa list` produces", async () => {
    const run = await runJest("features/regex-names/case[(]2[)][+]x.feature", JEST_EXAMPLE);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toMatch(/Tests:\s+1 passed, 1 total/u);
    expect(run.output).toContain("case(2)+x.feature");
  });

  it("selects the same file when the project is reached through a symlinked folder", async (context) => {
    const link = join(scratch, "project");
    try {
      // A junction needs no privilege on Windows; a symlink needs none elsewhere.
      symlinkSync(JEST_EXAMPLE, link, "junction");
    } catch {
      context.skip();
      return;
    }

    const run = await runJest("features/regex-names/case+1.feature", link);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toMatch(/Tests:\s+1 passed, 1 total/u);
    expect(run.output).not.toContain("case1.feature");
  });
});
