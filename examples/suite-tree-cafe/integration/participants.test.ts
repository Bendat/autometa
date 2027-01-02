/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Participants of `@autometa/playwright/ui` on the real Playwright runner, from the fixture in ./participants: a
// context each, a sign-in per role per worker, their videos, and the errors a step gets.

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "participants");
const playwrightCli = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

// CI installs the browser, so there a missing one is a failure. Elsewhere the tests are skipped.
const hasBrowser = Boolean(process.env.CI) || existsSync(chromium.executablePath());

/** The environment a nested run gets: none of this run's Vitest or Playwright state, and no Autometa selection. */
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_(?!BROWSERS_PATH)|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

const output = mkdtempSync(join(tmpdir(), "participants-"));
let lines: readonly string[] = [];

const resultOf = (scenario: string): string =>
  lines.find((line) => line.startsWith("RESULT [") && line.includes(scenario)) ?? lines.join("\n");
const attachmentsOf = (scenario: string): readonly string[] =>
  lines.filter((line) => line.startsWith(`ATTACHMENT [${scenario}]`)).map((line) => line.slice(`ATTACHMENT [${scenario}] `.length));
const stepsOf = (scenario: string): readonly string[] => lines.filter((line) => line.startsWith(`STEP [${scenario}]`));

describe.skipIf(!hasBrowser)("participants on Playwright", () => {
  beforeAll(async () => {
    lines = await new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        ["--import", "@autometa/playwright-loader/register", playwrightCli, "test", "--config", "playwright.config.ts"],
        { cwd: fixture, env: { ...cleanEnv(), PARTICIPANTS_OUTPUT: output }, maxBuffer: 16 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== "number") {
            reject(error);
            return;
          }
          resolve(`${stdout}${stderr}`.split("\n"));
        }
      );
    });
  }, 180_000);

  afterAll(() => rmSync(output, { recursive: true, force: true }));

  it("gives two participants a context each, each signed in as its role", () => {
    expect(resultOf("Two people, each in a browser of their own")).toContain("] passed");
  });

  it("runs a role's sign-in once per worker, as a step inside the Gherkin step that first needs the role", () => {
    expect(resultOf("The customer's sign-in is kept for the worker")).toContain("] passed");
    expect(stepsOf("Two people, each in a browser of their own").some((line) => line.includes("> customer › sign in"))).toBe(true);
    expect(stepsOf("The customer's sign-in is kept for the worker").some((line) => line.includes("sign in"))).toBe(false);
  });

  it("saves each role's sign-in under the project's output folder, in a folder of the fixture's own", () => {
    expect(readdirSync(join(output, "sign-in"))).toEqual(["participants-1"]);
    const files = readdirSync(join(output, "sign-in", "participants-1")).sort();
    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^barista-[0-9a-f]{8}\.worker-0\.json$/u);
    expect(files[1]).toMatch(/^customer-[0-9a-f]{8}\.worker-0\.json$/u);
  });

  it("attaches a video of each participant", () => {
    const attached = attachmentsOf("Two people, each in a browser of their own");
    expect(attached).toContain("video: Johnny video/webm");
    expect(attached).toContain("video: Sara video/webm");
  });

  it("fails a step that names a participant nobody bound, listing the bound names", () => {
    expect(resultOf("A participant nobody bound")).toContain(
      'AM3705: "Maria" is not a participant in this scenario: the bound names are Johnny.'
    );
  });

  it("fails the first step that needs a role whose sign-in fails, naming the role and the action", () => {
    expect(resultOf("A role whose sign-in fails")).toContain('AM3706: The guest role\'s sign-in, "sign in", failed: the guest desk is closed');
  });
});
