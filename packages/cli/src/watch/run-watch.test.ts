import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { registerRunCommand, type RunCommandOptions } from "../commands/run";

import { WATCH_SESSION_ENV } from "./protocol";
import { runWatch, watchChildArgv, type RunWatchOptions } from "./run-watch";

describe("watchChildArgv", () => {
  it("repeats the command on the standalone runtime, without --watch", () => {
    expect(watchChildArgv({ watch: true })).toEqual(["run", "--standalone"]);
  });

  it("carries every option of the command, and the paths last", () => {
    expect(
      watchChildArgv({
        watch: true,
        dryRun: true,
        tags: "@smoke and not @slow",
        noExclude: true,
        retries: 2,
        repeat: 3,
        workers: 4,
        formats: ["messages:out/run.ndjson"],
        verbose: true,
        strict: true,
        preflight: false,
        configPath: "autometa.config.ts",
        cacheDir: ".cache",
        environment: "ci",
        groups: ["shop", "admin"],
        modules: ["cart"],
        patterns: ["features/orders.feature", "features/bills"],
      })
    ).toEqual([
      "run",
      "--standalone",
      "--dry-run",
      "--tags",
      "@smoke and not @slow",
      "--no-exclude",
      "--retries",
      "2",
      "--repeat",
      "3",
      "--workers",
      "4",
      "--format",
      "messages:out/run.ndjson",
      "--verbose",
      "--strict",
      "--no-preflight",
      "--config",
      "autometa.config.ts",
      "--cache-dir",
      ".cache",
      "--environment",
      "ci",
      "--group",
      "shop",
      "--group",
      "admin",
      "--module",
      "cart",
      "features/orders.feature",
      "features/bills",
    ]);
  });

  it("leaves out an option that was not given", () => {
    expect(watchChildArgv({ watch: true, retries: 0, dryRun: false, preflight: true, noExclude: false })).toEqual([
      "run",
      "--standalone",
      "--retries",
      "0",
    ]);
  });

  it("carries a worker count of `auto` as it was written", () => {
    expect(watchChildArgv({ watch: true, workers: "auto" })).toEqual(["run", "--standalone", "--workers", "auto"]);
  });

  describe("every option of `autometa run`", () => {
    /**
     * One option set that makes the child take each flag of `run`, by its long name. The flags are listed against the command's
     * own options below, so an option added to `run` and not listed here fails this spec until the child repeats it or the list
     * says why it does not.
     */
    const carried: Readonly<Record<string, { readonly given: RunCommandOptions; readonly argv: readonly string[] }>> = {
      "--cache-dir": { given: { cacheDir: ".cache" }, argv: ["--cache-dir", ".cache"] },
      "--dry-run": { given: { dryRun: true }, argv: ["--dry-run"] },
      "--tags": { given: { tags: "@smoke" }, argv: ["--tags", "@smoke"] },
      "--no-exclude": { given: { noExclude: true }, argv: ["--no-exclude"] },
      "--retries": { given: { retries: 2 }, argv: ["--retries", "2"] },
      "--repeat": { given: { repeat: 3 }, argv: ["--repeat", "3"] },
      "--workers": { given: { workers: 2 }, argv: ["--workers", "2"] },
      "--format": { given: { formats: ["messages"] }, argv: ["--format", "messages"] },
      "--verbose": { given: { verbose: true }, argv: ["--verbose"] },
      "--ci-groups": { given: { ciGroups: "off" }, argv: ["--ci-groups", "off"] },
      "--strict": { given: { strict: true }, argv: ["--strict"] },
      "--no-preflight": { given: { preflight: false }, argv: ["--no-preflight"] },
      "--config": { given: { configPath: "autometa.config.ts" }, argv: ["--config", "autometa.config.ts"] },
      "--environment": { given: { environment: "ci" }, argv: ["--environment", "ci"] },
      "--group": { given: { groups: ["shop"] }, argv: ["--group", "shop"] },
      "--module": { given: { modules: ["cart"] }, argv: ["--module", "cart"] },
    };

    /** The options the child does not repeat, each for a reason: it is the child's own, or it names another runtime. */
    const notCarried: Readonly<Record<string, string>> = {
      "--watch": "the child is one run: the supervisor is what watches",
      "--standalone": "the child always runs on the standalone runtime, so it is always written",
      "--handover": "passes runner arguments to a native runner, which a standalone child has none of",
    };

    const runOptions = (): string[] => {
      const command = registerRunCommand(new Command());
      return command.options.map((option) => option.long ?? option.short ?? option.flags);
    };

    it("lists every option the command has, as carried or as not carried with a reason", () => {
      const known = [...Object.keys(carried), ...Object.keys(notCarried)].sort();
      expect(runOptions().sort()).toEqual(known);
    });

    it.each(Object.entries(carried))("passes %s to the child", (_flag, { given, argv }) => {
      const child = watchChildArgv({ watch: true, ...given });
      expect(child.slice(0, 2)).toEqual(["run", "--standalone"]);
      expect(child.slice(2)).toEqual(argv);
    });

    it("never passes --watch to the child, so the child is one run", () => {
      expect(watchChildArgv({ watch: true })).not.toContain("--watch");
    });
  });
});

/** The stand-in entry reads where the cache is from this variable. */
const FAKE_CACHE_DIR = "FAKE_CACHE_DIR";

describe("the session of a watch", () => {
  let dir = "";
  let project = "";
  let cacheDir = "";
  let entry = "";
  /** Every watch a test started, so one that a failing test left behind is ended with it. */
  let started: Promise<unknown>[] = [];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-run-watch-"));
    project = join(dir, "project");
    cacheDir = join(project, ".cache");
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, "autometa.config.ts"), "export default {};\n", "utf8");
    // A stand-in for the CLI: a run that leaves the record a run leaves, in the folder of the session it was given.
    entry = join(dir, "entry.cjs");
    writeFileSync(
      entry,
      `exports.runCli = () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const session = process.env.AUTOMETA_WATCH_SESSION;
  if (!session) { process.exit(3); }
  const folder = path.join(process.env.FAKE_CACHE_DIR, "watch", session);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "consumers.json"), "{}");
};
`,
      "utf8"
    );
    for (const key of [FAKE_CACHE_DIR, WATCH_SESSION_ENV]) {
      saved[key] = process.env[key];
    }
    process.env[FAKE_CACHE_DIR] = cacheDir;
    delete process.env[WATCH_SESSION_ENV];
  });

  afterEach(async () => {
    process.emit("SIGINT");
    await Promise.allSettled(started);
    started = [];
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    rmSync(dir, { recursive: true, force: true });
  });

  /** A stand-in for starting a run, with no process: the run leaves its record at once and has ended. */
  const startRun: NonNullable<RunWatchOptions["startRun"]> = ({ session }) => () => {
    const folder = join(cacheDir, "watch", session ?? "no-session");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "consumers.json"), "{}", "utf8");
    return { done: Promise.resolve({ exitCode: 0 }), interrupt: () => undefined };
  };

  /** Starts a watch. `firstRunEnded` resolves at the line the watch writes once its run has ended. */
  const start = (
    overrides: Partial<RunWatchOptions> = { startRun }
  ): { readonly ended: ReturnType<typeof runWatch>; readonly firstRunEnded: Promise<void> } => {
    let watching!: () => void;
    const firstRunEnded = new Promise<void>((resolve) => {
      watching = resolve;
    });
    const ended = runWatch({
      options: { watch: true },
      cwd: project,
      projectRoot: project,
      configPath: join(project, "autometa.config.ts"),
      cacheDir,
      formatSpecs: [],
      write: (line) => {
        if (line.startsWith("Watching")) {
          watching();
        }
      },
      stdout: { isTTY: false, write: () => true } as unknown as NodeJS.WriteStream,
      stdin: { isTTY: false } as unknown as NodeJS.ReadStream,
      ...overrides,
    });
    started.push(ended);
    return { ended, firstRunEnded };
  };

  // The one test here that starts a process. Starting Node has taken seconds on a loaded Windows runner, and the run from the
  // repository root does not read this package's `testTimeout`, so the test says how long it may take.
  it("is given to every run, and its folder is removed when the watch ends", { timeout: 30_000 }, async () => {
    const { ended, firstRunEnded } = start({ entry });

    await firstRunEnded;
    const sessions = readdirSync(join(cacheDir, "watch"));
    expect(sessions).toHaveLength(1);
    expect(existsSync(join(cacheDir, "watch", sessions[0] ?? "", "consumers.json"))).toBe(true);

    process.emit("SIGINT");
    const result = await ended;

    expect(result.exitCode).toBe(130);
    expect(existsSync(join(cacheDir, "watch", sessions[0] ?? ""))).toBe(false);
  });

  it("is a new one for each watch of the project, so two watches do not share a record", async () => {
    const first = start();
    await first.firstRunEnded;
    const second = start();
    await second.firstRunEnded;

    expect(readdirSync(join(cacheDir, "watch"))).toHaveLength(2);

    process.emit("SIGINT");
    await Promise.all([first.ended, second.ended]);

    expect(readdirSync(join(cacheDir, "watch"))).toEqual([]);
  });

  it("clears the folders of watches that were killed more than a day ago when a watch starts", async () => {
    const stale = join(cacheDir, "watch", "killedlongago");
    const recent = join(cacheDir, "watch", "killedjustnow");
    for (const folder of [stale, recent]) {
      mkdirSync(folder, { recursive: true });
    }
    const old = new Date(Date.now() - 26 * 3_600_000);
    utimesSync(stale, old, old);
    const { ended, firstRunEnded } = start();

    await firstRunEnded;
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(recent)).toBe(true);

    process.emit("SIGINT");
    await ended;
  });
});
