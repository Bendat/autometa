/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";

// Playwright's `page` and `request` on the world, through the built loader and executor on the real Playwright runner,
// from the fixture in ./playwright-fixtures.

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "playwright-fixtures");
const playwrightCli = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

// CI installs the browser, so there a missing one is a failure. Elsewhere the test that needs it is skipped.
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

const run = (extra: NodeJS.ProcessEnv): Promise<readonly string[]> => {
  const dir = mkdtempSync(join(tmpdir(), "playwright-fixtures-"));
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--import", "@autometa/playwright-loader/register", playwrightCli, "test", "--config", "playwright.config.ts"],
      { cwd: fixture, env: { ...cleanEnv(), FIXTURES_OUTPUT: dir, ...extra }, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        rmSync(dir, { recursive: true, force: true });
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(`${stdout}${stderr}`.split("\n"));
      }
    );
  });
};

const resultOf = (lines: readonly string[], scenario: string): string =>
  lines.find((line) => line.startsWith("RESULT [") && line.includes(scenario)) ?? lines.join("\n");

/** The steps of a scenario, each written under the steps it is in. */
const stepsOf = (lines: readonly string[], scenario: string): readonly string[] =>
  lines.filter((line) => line.startsWith("STEP [") && line.includes(scenario));

describe("Playwright's fixtures on the world", () => {
  it("launches a browser for the node that declares page, and for no other", async () => {
    const lines = await run({ FIXTURES_NO_BROWSER: "1" });

    expect(resultOf(lines, "asks without a browser")).toContain("] passed");
    expect(resultOf(lines, "puts up a sign")).toContain("browserType.launch");
  }, 180_000);

  it("refuses page in a node that did not declare it, naming the node and the line", async () => {
    const lines = await run({ FIXTURES_NO_BROWSER: "1" });

    expect(resultOf(lines, "reads a page it did not declare")).toContain("AM2538");
    expect(resultOf(lines, "reads a page it did not declare")).toContain('add playwright: ["page"] to the definition of "plain"');
  }, 180_000);

  it("shows what request does inside the Gherkin step, in Playwright's own report", async () => {
    const lines = await run({ FIXTURES_NO_BROWSER: "1" });

    const inside = stepsOf(lines, "asks without a browser").filter((line) => /When the door is asked over request > .*GET/u.test(line));
    expect(inside, lines.join("\n")).not.toHaveLength(0);
  }, 180_000);

  it.skipIf(!hasBrowser)("shows the page's actions inside the step, and takes the page's screenshot", async () => {
    const lines = await run({});

    expect(resultOf(lines, "puts up a sign")).toContain("] passed");
    const inside = stepsOf(lines, "puts up a sign").filter((line) => /When the sign is put up on the page > .*(set ?content)/iu.test(line));
    expect(inside, lines.join("\n")).not.toHaveLength(0);
    expect(lines.filter((line) => line.startsWith("ATTACHMENT [") && line.includes("puts up a sign") && line.includes("image/png"))).not.toHaveLength(0);
  }, 180_000);
});
