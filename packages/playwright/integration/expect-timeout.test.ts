import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";

// CI installs the browser, so there a missing one is a failure. Elsewhere the test is skipped.
// eslint-disable-next-line turbo/no-undeclared-env-vars -- every CI sets it
const hasBrowser = Boolean(process.env["CI"]) || existsSync(chromium.executablePath());

describe.skipIf(!hasBrowser)("the locator matchers on the Playwright runner", () => {
  it("take the config's `expect.timeout` when there is no `within`", () => {
    const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
    const config = fileURLToPath(new URL("./expect-timeout/playwright.config.ts", import.meta.url));
    // A cold child run on a busy CI runner has taken most of a minute, nearly all of it loading, so the limit is wide.
    const run = spawnSync(process.execPath, [cli, "test", "-c", config], { encoding: "utf8", timeout: 150_000 });

    expect(`${run.stdout}${run.stderr}`).toContain("1 passed");
    expect(run.status).toBe(0);
  }, 180_000);
});
