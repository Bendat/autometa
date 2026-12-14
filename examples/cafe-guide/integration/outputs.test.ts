import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMMANDS, COVERAGE, RUN_MESSAGES, type GuideCommand } from "./commands";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..");
const outputs = join(project, "outputs");
const bin = join(project, "node_modules", "@autometa", "autometa", "dist", "bin.cjs");

/** `CAFE_GUIDE_WRITE_OUTPUTS=1 pnpm run test:integration` rewrites the files from what the commands print. */
const WRITE = process.env.CAFE_GUIDE_WRITE_OUTPUTS === "1";

/**
 * The environment a nested run gets: none of this run's Vitest or Autometa state, and no colour. It also has no CI marker.
 * The guide shows what a developer sees at a desk, and with `CI` set the commands print one more line (`.env.local` is not
 * read in CI), so `CI`, `GITHUB_ACTIONS` and `CONTINUOUS_INTEGRATION` are taken out whatever the machine that runs this sets.
 */
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { NO_COLOR: "1" };
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS|NODE_ENV|FORCE_COLOR|NO_COLOR|CI$|GITHUB_ACTIONS$|CONTINUOUS_INTEGRATION$)/u.test(key)) {
      env[key] = value;
    }
  }
  return env;
};

interface Ran {
  readonly code: number;
  readonly output: string;
}

const run = (args: readonly string[], cwd: string = project): Promise<Ran> =>
  new Promise((resolve) => {
    execFile(process.execPath, [bin, ...args], { cwd, env: cleanEnv(), maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, output: `${stdout}${stderr}` });
    });
  });

/**
 * What a page shows: the same text with what changes from one run to the next made steady. Timings become 5 ms (and the run's
 * 300 ms), the project's revision a row of zeros, and the project's folder a dot.
 */
export const normalise = (output: string): string =>
  output
    .replace(/\r\n/gu, "\n")
    .split(project)
    .join(".")
    // A scenario that is first to need a file (the OpenAPI spec a client names) can take seconds on a cold machine.
    .replace(/\(\d+(?:\.\d+)? (?:ms|s)\)/gu, "(5 ms)")
    .replace(/Duration: \d+(?:\.\d+)? (?:ms|s)/gu, "Duration: 300 ms")
    .replace(/^(\s+(?:parse|resolve|bind)\s+\w+\s+)\d+(?:\.\d+)? ms/gmu, (_all, head: string) => `${head}5 ms`)
    .replace(/^rev [0-9a-f]{12}$/gmu, "rev 000000000000")
    .replace(/[ \t]+$/gmu, "")
    .replace(/\n+$/u, "\n");

const check = async (command: GuideCommand): Promise<void> => {
  const { code, output } = await run(command.args);
  expect(code, `${command.shown} exits ${command.exitCode}`).toBe(command.exitCode);
  const file = join(outputs, `${command.id}.txt`);
  const shown = normalise(output);
  if (WRITE) {
    mkdirSync(outputs, { recursive: true });
    writeFileSync(file, shown);
    return;
  }
  expect(existsSync(file), `outputs/${command.id}.txt exists: run with CAFE_GUIDE_WRITE_OUTPUTS=1`).toBe(true);
  expect(shown, `${command.shown} prints what outputs/${command.id}.txt shows`).toBe(readFileSync(file, "utf8"));
};

describe("the output the guide shows", () => {
  it.each(COMMANDS.map((command) => [command.id, command] as const))("%s", async (_id, command) => {
    await check(command);
  });

  // The config and the files it names are found from the project's folder, wherever the command starts.
  it("runs the suite from a folder below the project's", async () => {
    const { code, output } = await run(["run", "--standalone"], join(project, "src"));
    expect(output).toContain("Environment: default | Total: 20 | Passed: 18 | Held: 1 | Pending: 1");
    expect(code).toBe(0);
  });

  it("run-messages, then coverage: the café's operations are all called", async () => {
    await check(RUN_MESSAGES);
    await check(COVERAGE);
  });
});
