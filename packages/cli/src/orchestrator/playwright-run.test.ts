import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutorConfig } from "@autometa/config";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({ spawn: spawnMock }));

import { orchestrate } from "./index";

let dir: string;
/** The selection file's list, read while Playwright "runs": the CLI removes the file afterwards. */
let selection: string[] | undefined;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pw-run-"));
  mkdirSync(join(dir, "features", "nested"), { recursive: true });
  writeFileSync(join(dir, "features", "a.feature"), "");
  writeFileSync(join(dir, "features", "nested", "b.feature"), "");
  writeFileSync(join(dir, "features", "readme.md"), "");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  spawnMock.mockReset();
  selection = undefined;
  spawnMock.mockImplementation((_command: string, _args: string[], options: { env: NodeJS.ProcessEnv }) => {
    const file = options.env.AUTOMETA_FEATURES;
    selection = file ? (JSON.parse(readFileSync(file, "utf8")) as string[]) : undefined;
    return {
      on(event: string, handler: (value?: unknown) => void) {
        if (event === "close") {
          queueMicrotask(() => handler(0));
        }
      },
    };
  });
});

const config = { runner: "playwright", roots: { features: ["features"], steps: ["steps"] } } as ExecutorConfig;
const run = (options: Partial<Parameters<typeof orchestrate>[0]> = {}) =>
  orchestrate({ cwd: dir, config, groups: undefined, modules: undefined, ...options });
// What follows Playwright's own entry file: the subcommand and its arguments.
const args = (): string[] => {
  const all: string[] = spawnMock.mock.calls[0]?.[1];
  return all.slice(all.indexOf("test"));
};
const env = (): NodeJS.ProcessEnv => spawnMock.mock.calls[0]?.[2]?.env;
const selected = (): string[] => selection ?? [];

describe("the Playwright command line", () => {
  it("passes no feature files to Playwright, which only knows the project's spec files", async () => {
    await run({ patterns: ["features/a.feature"] });

    expect(args()).toEqual(["test"]);
  });

  it("passes none for the config's feature roots either", async () => {
    await run();

    expect(args()).toEqual(["test"]);
    expect(env().AUTOMETA_FEATURES).toBeUndefined();
  });

  it("registers the loader for Playwright and its workers", async () => {
    await run();

    expect(env().NODE_OPTIONS).toContain("--import @autometa/playwright-loader/register");
  });

  it("carries the selection in a file AUTOMETA_FEATURES names, and removes it after the run", async () => {
    await run({ patterns: ["features/a.feature"] });

    const file = env().AUTOMETA_FEATURES as string;
    expect(file).toMatch(/features\.json$/u);
    expect(existsSync(file)).toBe(false);
  });

  it("carries a feature file argument as AUTOMETA_FEATURES, as an absolute path", async () => {
    await run({ patterns: ["features/a.feature"] });

    expect(selected()).toEqual([join(dir, "features", "a.feature")]);
  });

  it("expands a folder and a glob into the feature files they hold", async () => {
    await run({ patterns: ["features"] });
    expect(selected().sort()).toEqual([join(dir, "features", "a.feature"), join(dir, "features", "nested", "b.feature")]);

    spawnMock.mockClear();
    await run({ patterns: ["features/**/*.feature"] });
    expect(selected()).toHaveLength(2);
  });

  it("stops with a clear error when the selection names no feature file", async () => {
    await expect(run({ patterns: ["features/missing.feature"] })).rejects.toMatchObject({
      message: expect.stringMatching(/^AM1019 error: No feature files match "features\/missing\.feature"/u),
      code: "AM1019",
      exitCode: 2,
    });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("writes the paths in AM1019 with forward slashes, as written on any platform", async () => {
    await expect(run({ patterns: ["features\\missing.feature"] })).rejects.toMatchObject({
      message: expect.stringContaining('No feature files match "features/missing.feature"'),
      code: "AM1019",
    });
  });

  it("reads a folder's name literally, so glob characters in it select only that folder", async () => {
    // As a glob, `[api]` is a character class that matches the folder `a`, not `[api]`.
    mkdirSync(join(dir, "literal", "[api]"), { recursive: true });
    mkdirSync(join(dir, "literal", "a"), { recursive: true });
    writeFileSync(join(dir, "literal", "[api]", "c.feature"), "");
    writeFileSync(join(dir, "literal", "a", "d.feature"), "");

    await run({ patterns: ["literal/[api]"] });

    expect(selected()).toEqual([join(dir, "literal", "[api]", "c.feature")]);
  });

  it("carries a group or module selection (the features it resolved) the same way", async () => {
    await run({ selectedFeatures: ["features/nested/b.feature"] });

    expect(selected()).toEqual([join(dir, "features", "nested", "b.feature")]);
  });

  it("carries tags and dry run through the environment, and the arguments after -- through to Playwright", async () => {
    await run({ tags: "@smoke", dryRun: true, runnerArgs: ["--grep", "Brew"] });

    expect(env().AUTOMETA_TAGS).toBe("@smoke");
    expect(env().AUTOMETA_DRY_RUN).toBe("1");
    expect(args()).toEqual(["test", "--grep", "Brew"]);
  });

  it("starts Playwright's interactive mode for --watch", async () => {
    await run({ watch: true });

    expect(args()).toEqual(["test", "--ui"]);
  });
});
