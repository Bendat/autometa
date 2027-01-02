import { spawn } from "node:child_process";
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AFTER_TAKEAWAY, COMMANDS, COVERAGE, RUN_MESSAGES, type GuideCommand } from "./commands";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..");
const outputs = join(project, "outputs");
const bin = join(project, "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const reportBin = join(project, "node_modules", "@autometa", "report", "dist", "bin.cjs");
/** How each host is started, from the project's folder. Playwright needs Autometa's loader registered first. */
const HOSTS: Readonly<Record<NonNullable<GuideCommand["tool"]>, readonly string[]>> = {
  vitest: [join(project, "node_modules", "vitest", "vitest.mjs")],
  jest: [join(project, "node_modules", "jest", "bin", "jest.js")],
  playwright: ["--import", "@autometa/playwright-loader/register", join(project, "node_modules", "@playwright", "test", "cli.js")],
};

/** The lines of an output a page shows, when the command names them. */
const kept = (command: GuideCommand, output: string): string =>
  command.keep === undefined
    ? output
    : `${output
        .split("\n")
        .filter((line) => command.keep?.test(line) === true)
        .join("\n")}\n`;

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
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS|NODE_ENV|FORCE_COLOR|NO_COLOR|CI$|GITHUB_ACTIONS$|GITLAB_CI$|TF_BUILD$|CONTINUOUS_INTEGRATION$|GITHUB_WORKSPACE$)/u.test(key)) {
      env[key] = value;
    }
  }
  return { ...env, ...extra };
};

interface Ran {
  readonly code: number;
  readonly output: string;
}

// Both streams go to one file, as they go to one terminal, so what was printed first is read first.
const node = async (args: readonly string[], cwd: string = project, env: Readonly<Record<string, string>> = {}): Promise<Ran> => {
  const folder = mkdtempSync(join(tmpdir(), "cafe-guide-output-"));
  const file = join(folder, "output.txt");
  const handle = openSync(file, "a");
  try {
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(process.execPath, [...args], { cwd, env: cleanEnv(env), stdio: ["ignore", handle, handle] });
      child.on("error", reject);
      child.on("close", (exit) => {
        resolve(exit ?? 1);
      });
    });
    return { code, output: readFileSync(file, "utf8") };
  } finally {
    closeSync(handle);
    rmSync(folder, { recursive: true, force: true });
  }
};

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
 * 300 ms), the project's revision a row of zeros, the project's folder a dot, and the port and the order's id of a failed
 * exchange one of each.
 */
export const normalise = (output: string, folder: string = project): string =>
  output
    .replace(/\r\n/gu, "\n")
    // GitLab's section markers carry the time, and are written with control characters a page cannot show.
    .replace(/\u001b\[0K/gu, "\\e[0K")
    .replace(/\r(?=\\e\[0K)/gu, "\\r")
    .replace(/(section_(?:start|end)):\d+:/gu, "$1:1700000000:")
    .split(folder)
    .join(".")
    // A scenario that is first to need a file (the OpenAPI spec a client names) can take seconds on a cold machine.
    .replace(/\(\d+(?:\.\d+)? (?:ms|s)\)/gu, "(5 ms)")
    .replace(/\(text\/plain, [\d.]+ B\)/gu, "(text/plain, 389 B)")
    .replace(/127\.0\.0\.1:\d+/gu, "127.0.0.1:41873")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu, "7f3c1a2e-9b4d-4c6a-8e21-5d0f6a9c1b34")
    .replace(/^(\s+← \d{3} .*?)\s+\d+(?:\.\d+)? ms$/gmu, "$1   5 ms")
    .replace(/Duration: \d+(?:\.\d+)? (?:ms|s)/gu, "Duration: 300 ms")
    // The CLI pads a stage's duration to 8 characters and puts two spaces before a count, so both are written again as for 5 ms.
    .replace(/^(\s+(?:parse|resolve|bind)\s+\w+\s+)\d+(?:\.\d+)? ms[ \t]*/gmu, (_all, head: string) => `${head}${"5 ms".padEnd(8)}  `)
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
    for (const name of without) rmSync(join(folder, name), { recursive: true, force: true });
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
    command.tool !== undefined
      ? await node([...HOSTS[command.tool], ...command.args], project, env)
      : command.drafts === undefined && command.starter !== true && command.without === undefined
      ? await run(command.args, project, env)
      : await withDrafts(command.drafts ?? {}, command.starter === true, command.without ?? [], async (folder) => {
          const result = await run(command.args, folder, env);
          return { code: result.code, output: normalise(result.output, folder) };
        });
  const { code, output } = ran;
  expect(code, `${command.shown} exits ${command.exitCode}`).toBe(command.exitCode);
  const file = join(outputs, `${command.id}.txt`);
  const shown = kept(command, normalise(output));
  if (WRITE) {
    mkdirSync(outputs, { recursive: true });
    writeFileSync(file, shown);
    return;
  }
  expect(existsSync(file), `outputs/${command.id}.txt exists: run with CAFE_GUIDE_WRITE_OUTPUTS=1`).toBe(true);
  expect(shown, `${command.shown} prints what outputs/${command.id}.txt shows`).toBe(readFileSync(file, "utf8"));
};

/** What the project holds that the guide builds. The scaffolding of this example's own tests is left out. */
const NOT_IN_THE_TREE = new Set(["node_modules", ".turbo", "outputs", "integration", ".scratch", "reports", "test-results", "load", "vitest.integration.config.ts", ".gitignore"]);

/** The project as a tree of names, folders first, the way `tree` draws it. `left` names paths that are not listed. */
export const listing = (folder: string, prefix = "", left: ReadonlySet<string> = new Set()): string => {
  const entries = readdirSync(folder)
    .filter((name) => !NOT_IN_THE_TREE.has(name) && !left.has(join(folder, name)))
    .sort((a, b) => Number(statSync(join(folder, b)).isDirectory()) - Number(statSync(join(folder, a)).isDirectory()) || a.localeCompare(b));
  const lines = prefix === "" ? ["cafe/"] : [];
  entries.forEach((name, index) => {
    const last = index === entries.length - 1;
    const directory = statSync(join(folder, name)).isDirectory();
    lines.push(`${prefix}${last ? "└── " : "├── "}${name}${directory ? "/" : ""}`);
    if (directory) lines.push(listing(join(folder, name), `${prefix}${last ? "    " : "│   "}`, left));
  });
  return `${lines.filter((line) => line !== "").join("\n")}${prefix === "" ? "\n" : ""}`;
};

describe("the output the guide shows", () => {
  it.each(COMMANDS.map((command) => [command.id, command] as const))("%s", async (_id, command) => {
    await check(command);
  });

  // The text the client attaches to a call when `capture` is on: the report holds it, and the terminal names it. Keys are
  // masked, and a call to another origin does not carry the café's `api-key`.
  it.each([
    ["capture", "src/features/published-menu.feature", "GET /menu 200"],
    ["capture-loyalty", "src/features/loyalty/loyalty.feature", "GET /cards/Maya 200"],
  ])("%s: what the client attaches to a call, with the key masked", async (id, feature, fileName) => {
    const messages = join(project, "reports", `${id}.ndjson`);
    const { code } = await run(["run", "--standalone", "--format", `messages:${messages}`, feature]);
    expect(code).toBe(0);
    const attachments = readFileSync(messages, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { attachment?: { body: string; mediaType: string; fileName?: string } })
      .flatMap((message) => (message.attachment?.mediaType === "text/plain" ? [message.attachment] : []));
    expect(attachments.map((attachment) => attachment.fileName)).toEqual([fileName]);
    const shown = `${(attachments[0]?.body ?? "")
      .replace(/127\.0\.0\.1:\d+/gu, "127.0.0.1:41873")
      .replace(/^< date: .*$/gmu, "< date: Mon, 14 Dec 2026 12:00:00 GMT")
      .replace(/\(\d+(?:\.\d+)? (?:ms|s)\)/gu, "(5 ms)")}\n`;
    const file = join(outputs, `${id}.txt`);
    if (WRITE) {
      writeFileSync(file, shown);
      return;
    }
    expect(readFileSync(file, "utf8")).toBe(shown);
  });

  // `verify` pads a stage's duration to a column, so its line has to read the same however long the stage really took.
  it.each([5, 24, 124, 1240])("normalise: a verify stage of %i ms reads as one of 5 ms", (ms) => {
    const line = `  resolve  failed   ${`${ms} ms`.padEnd(8)}  1 finding\n`;
    expect(normalise(line)).toBe("  resolve  failed   5 ms      1 finding\n");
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

  // Chapter 10 shows the folders it adds beside the root's, as the project stands at that chapter.
  it("tree-groups: the features, glue and lib folders", () => {
    const left = new Set([...AFTER_TAKEAWAY, "src/features/vouchers.feature", "src/lib/loyalty"].map((path) => join(project, path)));
    const shown = ["features", "glue", "lib"]
      .map((name) => listing(join(project, "src", name), "  ", left).replace(/^ {2}/gmu, ""))
      .map((below, index) => `src/${["features", "glue", "lib"][index]}/\n${below}\n`)
      .join("");
    const file = join(outputs, "tree-groups.txt");
    if (WRITE) {
      writeFileSync(file, shown);
      return;
    }
    expect(readFileSync(file, "utf8")).toBe(shown);
  });

  // Chapter 10 shows the alias as a line to add to package.json, and JSON has no regions to name it by.
  it("imports.json: the alias chapter 10 shows is the one the project has", () => {
    const read = (path: string): { imports?: unknown } => JSON.parse(readFileSync(path, "utf8")) as { imports?: unknown };
    expect(read(join(here, "drafts", "imports.json")).imports).toEqual(read(join(project, "package.json")).imports);
  });

  // The config and the files it names are found from the project's folder, wherever the command starts.
  it("runs the suite from a folder below the project's", async () => {
    const { code, output } = await run(["run", "--standalone"], join(project, "src"));
    expect(output).toContain("Environment: default | Total: 26 | Passed: 24 | Held: 1 | Pending: 1");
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

  // Chapter 17: the report with the project's groups, the coverage and a history; then a second report that only reads it.
  it("report-guide, then report-again: the report chapter 17 builds", async () => {
    await check(RUN_MESSAGES);
    await check(COVERAGE);
    const listed = await run(["list", "--json", "--groups", "--modules", "--features"]);
    expect(listed.code).toBe(0);
    writeFileSync(join(project, "reports", "project.json"), listed.output);
    rmSync(join(project, "reports", "history.jsonl"), { force: true });
    const args = [
      reportBin,
      "reports/run.ndjson",
      "--project",
      "reports/project.json",
      "--coverage",
      "reports/cafe.coverage.json",
      "--history",
      "reports/history.jsonl",
    ];
    // The size changes with the report's own code; the page shows one.
    const sized = (output: string): string => normalise(output).replace(/\(\d+ KB\)/u, "(301 KB)");
    const appended = await node([...args, "--append"]);
    expect(appended.code, appended.output).toBe(0);
    shows("report-guide", sized(appended.output));
    // The next run, as a pull request reads it: a new Messages file, compared with the history and not added to it.
    await check(RUN_MESSAGES);
    const read = await node(args);
    expect(read.code, read.output).toBe(0);
    shows("report-again", sized(read.output));
  });

  // The how-to "Fold passed scenarios in CI logs": one run for each provider, of a scenario that passes and one that fails.
  it.each(["github", "gitlab", "azure"])("howto-ci-%s: a passed scenario folded and a failed one open", async (provider) => {
    const shown = await withDrafts({ "src/features/ci-logs.feature": "ci-logs.feature" }, false, [], async (folder) => {
      const ran = await run(["run", "--standalone", "--ci-groups", provider, "src/features/ci-logs.feature"], folder, {
        AUTOMETA_RETRIES: "0",
      });
      expect(ran.code).toBe(1);
      return normalise(ran.output, folder);
    });
    shows(`howto-ci-${provider}`, shown);
  });

  // The how-to "Write and read a Messages stream": its script, run on the file the run wrote.
  it("howto-read-run: the script lists the scenarios that did not pass", async () => {
    await check(RUN_MESSAGES);
    const read = await node([join(here, "how-to", "read-run.ts"), "reports/run.ndjson"]);
    expect(read.code, read.output).toBe(0);
    shows("howto-read-run", normalise(read.output));
  });
});
