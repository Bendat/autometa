/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

// The loader under test is the built one, as Node loads it from `--import`: build @autometa/playwright-loader first.
const registerUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "register.js")).href;

const idSeenBy = (env: Record<string, string | undefined>): string => {
  const result = spawnSync(process.execPath, ["--import", registerUrl, "-e", "process.stdout.write(process.env.AUTOMETA_RUN_ID ?? 'none')"], {
    env: { ...process.env, AUTOMETA_RUN_ID: undefined, TEST_WORKER_INDEX: undefined, ...env } as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
};

/**
 * `--import @autometa/playwright-loader/register` runs in Playwright's runner process and again in each worker. The runner
 * gives itself a run id before it starts the workers (they inherit it), and a worker keeps the one it was given (U1).
 */
describe("the playwright loader's register entry and the run's id", () => {
  it("gives the runner process a run id, which its workers would inherit", () => {
    expect(idSeenBy({})).toMatch(/^[0-9a-z]{13}$/u);
  });

  it("keeps the id the runner already has", () => {
    expect(idSeenBy({ AUTOMETA_RUN_ID: "fromthecli123" })).toBe("fromthecli123");
  });

  it("leaves a worker without one alone: it is not the process that starts the workers", () => {
    expect(idSeenBy({ TEST_WORKER_INDEX: "0" })).toBe("none");
  });
});
