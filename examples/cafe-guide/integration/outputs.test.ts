import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMMANDS, COVERAGE, RUN_MESSAGES, type GuideCommand } from "./commands";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..");
const outputs = join(project, "outputs");
const bin = join(project, "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const reportBin = join(project, "node_modules", "@autometa", "report", "dist", "bin.cjs");

/** `CAFE_GUIDE_WRITE_OUTPUTS=1 pnpm run test:integration` rewrites the files from what the commands print. */
const WRITE = process.env.CAFE_GUIDE_WRITE_OUTPUTS === "1";

/**
 * The environment a nested run gets: none of this run's Vitest or Autometa state, and no colour. It also has no CI marker.
 * The guide shows what a developer sees at a desk, and with `CI` set the commands print one more line (`.env.local` is not
 * read in CI), so `CI`, `GITHUB_ACTIONS` and `CONTINUOUS_INTEGRATION` are taken out whatever the machine that runs this sets.
 */
const cleanEnv = (extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { NO_COLOR: "1" };
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS|NODE_ENV|FORCE_COLOR|NO_COLOR|CI$|GITHUB_ACTIONS$|CONTINUOUS_INTEGRATION$)/u.test(key)) {
      env[key] = value;
    }
  }
  return { ...env, ...extra };
};

interface Ran {
  readonly code: number;
  readonly output: string;
}

const node = (args: readonly string[], cwd: string = project, env: Readonly<Record<string, string>> = {}): Promise<Ran> =>
  new Promise((resolve) => {
    execFile(process.execPath, [...args], { cwd, env: cleanEnv(env), maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, output: `${stdout}${stderr}` });
    });
  });

const run = (args: readonly string[], cwd: string = project, env: Readonly<Record<string, string>> = {}): Promise<Ran> =>
  node([bin, ...args], cwd, env);

/** Compares what a how-to shows with `outputs/<id>.txt`, or writes it. */
const shows = (id: string, shown: string): void => {
  const file = join(outputs, `${id}.txt`);
  if (WRITE) {
    writeFileSync(file, shown);
    return;
  }
  expect(existsSync(file), `outputs/${id}.txt exists: run with CAFE_GUIDE_WRITE_OUTPUTS=1`).toBe(true);
  expect(shown).toBe(readFileSync(file, "utf8"));
};

/**
 * What a page shows: the same text with what changes from one run to the next made steady. Timings become 5 ms (and the run's
 * 300 ms), the project's revision a row of zeros, and the project's folder a dot.
 */
export const normalise = (output: string, folder: string = project): string =>
  output
    .replace(/\r\n/gu, "\n")
    .split(folder)
    .join(".")
    // A scenario that is first to need a file (the OpenAPI spec a client names) can take seconds on a cold machine.
    .replace(/\(\d+(?:\.\d+)? (?:ms|s)\)/gu, "(5 ms)")
    .replace(/\(text\/plain, [\d.]+ B\)/gu, "(text/plain, 389 B)")
    .replace(/Duration: \d+(?:\.\d+)? (?:ms|s)/gu, "Duration: 300 ms")
    .replace(/^(\s+(?:parse|resolve|bind)\s+\w+\s+)\d+(?:\.\d+)? ms/gmu, (_all, head: string) => `${head}5 ms`)
    .replace(/^rev [0-9a-f]{12}$/gmu, "rev 000000000000")
    .replace(/[ \t]+$/gmu, "")
    .replace(/\n+$/u, "\n");

/**
 * The project as the reader has it when a command runs on drafts: a copy beside the original, in a folder git ignores, with the
 * draft files added. The copy finds `node_modules` from the project's folder above it, so nothing is installed or linked.
 */
const withDrafts = async <T>(
  drafts: Readonly<Record<string, string>>,
  starter: boolean,
  without: readonly string[],
  use: (folder: string) => Promise<T>
): Promise<T> => {
  const folder = join(project, ".scratch", `run-${process.pid}-${Date.now()}`);
  mkdirSync(folder, { recursive: true });
  try {
    if (starter) {
      // Chapter 2's project: its own config and root, and the opening feature with its step.
      mkdirSync(join(folder, "src", "features"), { recursive: true });
      mkdirSync(join(folder, "src", "steps"), { recursive: true });
      cpSync(join(here, "starter", "autometa.config.ts"), join(folder, "autometa.config.ts"));
      cpSync(join(here, "starter", "suite.ts"), join(folder, "src", "suite.ts"));
      cpSync(join(here, "starter", "package.json"), join(folder, "package.json"));
      cpSync(join(here, "starter", "tsconfig.json"), join(folder, "tsconfig.json"));
      cpSync(join(project, "src", "features", "opening.feature"), join(folder, "src", "features", "opening.feature"));
      cpSync(join(project, "src", "steps", "opening.steps.ts"), join(folder, "src", "steps", "opening.steps.ts"));
    } else {
      for (const name of ["autometa.config.ts", "openapi.json", "package.json", ".env", ".env.ci", "src"]) {
        cpSync(join(project, name), join(folder, name), { recursive: true });
      }
    }
    if (!starter) {
      // The copy is two folders deeper than the project, so the shared tsconfig it extends is two folders further up.
      writeFileSync(
        join(folder, "tsconfig.json"),
        readFileSync(join(project, "tsconfig.json"), "utf8").replace("../../configuration", "../../../../configuration")
      );
    }
    for (const name of without) rmSync(join(folder, name), { force: true });
    for (const [target, draft] of Object.entries(drafts)) {
      cpSync(join(here, "drafts", draft), join(folder, target));
    }
    return await use(folder);
  } finally {
    rmSync(join(project, ".scratch"), { recursive: true, force: true });
  }
};

const check = async (command: GuideCommand): Promise<void> => {
  const env = { ...command.env, ...(command.withoutRetries === true ? { AUTOMETA_RETRIES: "0" } : {}) };
  const ran =
    command.drafts === undefined && command.starter !== true && command.without === undefined
      ? await run(command.args, project, env)
      : await withDrafts(command.drafts ?? {}, command.starter === true, command.without ?? [], async (folder) => {
          const result = await run(command.args, folder, env);
          return { code: result.code, output: normalise(result.output, folder) };
        });
  const { code, output } = ran;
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

/** What the project holds that the guide builds. The scaffolding of this example's own tests is left out. */
const NOT_IN_THE_TREE = new Set(["node_modules", ".turbo", "outputs", "integration", ".scratch", "reports", "test-results", "vitest.integration.config.ts", ".gitignore"]);

/** The project as a tree of names, folders first, the way `tree` draws it. */
export const listing = (folder: string, prefix = ""): string => {
  const entries = readdirSync(folder)
    .filter((name) => !NOT_IN_THE_TREE.has(name))
    .sort((a, b) => Number(statSync(join(folder, b)).isDirectory()) - Number(statSync(join(folder, a)).isDirectory()) || a.localeCompare(b));
  const lines = prefix === "" ? ["cafe/"] : [];
  entries.forEach((name, index) => {
    const last = index === entries.length - 1;
    const directory = statSync(join(folder, name)).isDirectory();
    lines.push(`${prefix}${last ? "└── " : "├── "}${name}${directory ? "/" : ""}`);
    if (directory) lines.push(listing(join(folder, name), `${prefix}${last ? "    " : "│   "}`));
  });
  return `${lines.filter((line) => line !== "").join("\n")}${prefix === "" ? "\n" : ""}`;
};

describe("the output the guide shows", () => {
  it.each(COMMANDS.map((command) => [command.id, command] as const))("%s", async (_id, command) => {
    await check(command);
  });

  // The text the client attaches to a call when `capture` is on: the report holds it, and the terminal names it. The key is masked.
  it("capture: what the client attaches to a call, with the key masked", async () => {
    const messages = join(project, "reports", "capture.ndjson");
    const { code } = await run(["run", "--standalone", "--format", `messages:${messages}`, "src/features/published-menu.feature"]);
    expect(code).toBe(0);
    const attachments = readFileSync(messages, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { attachment?: { body: string; mediaType: string; fileName?: string } })
      .flatMap((message) => (message.attachment?.mediaType === "text/plain" ? [message.attachment] : []));
    expect(attachments.map((attachment) => attachment.fileName)).toEqual(["GET /menu 200"]);
    const shown = `${(attachments[0]?.body ?? "")
      .replace(/127\.0\.0\.1:\d+/gu, "127.0.0.1:41873")
      .replace(/^< date: .*$/gmu, "< date: Mon, 14 Dec 2026 12:00:00 GMT")
      .replace(/\(\d+ ms\)/gu, "(5 ms)")}\n`;
    const file = join(outputs, "capture.txt");
    if (WRITE) {
      writeFileSync(file, shown);
      return;
    }
    expect(readFileSync(file, "utf8")).toBe(shown);
  });

  it("tree: the folder the guide builds, as a listing", () => {
    const shown = listing(project);
    const file = join(outputs, "tree.txt");
    if (WRITE) {
      writeFileSync(file, shown);
      return;
    }
    expect(readFileSync(file, "utf8")).toBe(shown);
  });

  // The config and the files it names are found from the project's folder, wherever the command starts.
  it("runs the suite from a folder below the project's", async () => {
    const { code, output } = await run(["run", "--standalone"], join(project, "src"));
    expect(output).toContain("Environment: default | Total: 23 | Passed: 21 | Held: 1 | Pending: 1");
    expect(code).toBe(0);
  });

  it("run-messages, then coverage: the café's operations are all called", async () => {
    await check(RUN_MESSAGES);
    await check(COVERAGE);
  });

  // The how-to "Build a report": the run's file and the project listing, then a report that adds the run to a history.
  it("howto-report: a report with groups, modules and a history", async () => {
    await check(RUN_MESSAGES);
    const listed = await run(["list", "--json", "--groups", "--modules", "--features"]);
    expect(listed.code).toBe(0);
    writeFileSync(join(project, "reports", "project.json"), listed.output);
    rmSync(join(project, "reports", "history.jsonl"), { force: true });
    const built = await node([
      reportBin,
      "reports/run.ndjson",
      "--project",
      "reports/project.json",
      "--history",
      "reports/history.jsonl",
      "--append",
    ]);
    expect(built.code, built.output).toBe(0);
    // The size changes with the report's own code; the page shows one.
    shows("howto-report", normalise(built.output).replace(/\(\d+ KB\)/u, "(301 KB)"));
  });

  // The how-to "Write and read a Messages stream": its script, run on the file the run wrote.
  it("howto-read-run: the script lists the scenarios that did not pass", async () => {
    await check(RUN_MESSAGES);
    const read = await node([join(here, "how-to", "read-run.ts"), "reports/run.ndjson"]);
    expect(read.code, read.output).toBe(0);
    shows("howto-read-run", normalise(read.output));
  });
});
