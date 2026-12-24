import { existsSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

import type { RunCommandOptions, RunCommandResult } from "../commands/run";
import type { MessagesFormatSpec } from "../utils/messages-output";

import { startRunChild } from "./child-process";
import { newWatchSession, removeStaleWatchSessions, removeWatchSession } from "./consumers";
import { watchFolder } from "./fs-source";
import { terminalKeys } from "./keys";
import { createSupervisor } from "./supervisor";
import { createIgnoredFilter, createTriggerFilter } from "./triggers";

/** What the supervisor needs from the command that is already loaded and checked. */
export interface RunWatchOptions {
  /** The command's own options: the run it starts is this one, without `--watch`. */
  readonly options: RunCommandOptions;
  readonly cwd: string;
  /** The config file's folder: the folder that is watched. */
  readonly projectRoot: string;
  readonly configPath: string;
  /** The compile cache's folder, which the run writes. */
  readonly cacheDir: string;
  /** `builder.outDir`, when the config sets one: compiled bundles are written there. */
  readonly builderOutDir?: string | undefined;
  readonly formatSpecs: readonly MessagesFormatSpec[];
  /** Where the supervisor's lines go. Defaults to standard output. */
  readonly write?: ((line: string) => void) | undefined;
  readonly stdout?: NodeJS.WriteStream | undefined;
  readonly stdin?: NodeJS.ReadStream | undefined;
  /** The CLI entry each run starts through. Defaults to this package's own; a test hands in a stand-in. */
  readonly entry?: string | undefined;
  /** How runs are started. Defaults to a fresh process for each; a test hands in one that starts none. */
  readonly startRun?: typeof startRunChild | undefined;
}

/** The arguments `autometa` takes to repeat this run: every option of the command but `--watch`, on the standalone runtime. */
export function watchChildArgv(options: RunCommandOptions): string[] {
  const argv = ["run", "--standalone"];
  const push = (flag: string, value?: string | number): void => {
    argv.push(flag);
    if (value !== undefined) {
      argv.push(String(value));
    }
  };
  if (options.dryRun === true) push("--dry-run");
  if (options.tags) push("--tags", options.tags);
  if (options.noExclude === true) push("--no-exclude");
  if (options.retries !== undefined) push("--retries", options.retries);
  if (options.repeat !== undefined) push("--repeat", options.repeat);
  if (options.workers !== undefined) push("--workers", options.workers);
  for (const format of options.formats ?? []) push("--format", format);
  if (options.verbose === true) push("--verbose");
  if (options.ciGroups !== undefined) push("--ci-groups", options.ciGroups);
  if (options.strict === true) push("--strict");
  if (options.preflight === false) push("--no-preflight");
  if (options.configPath) push("--config", options.configPath);
  if (options.cacheDir) push("--cache-dir", options.cacheDir);
  if (options.environment) push("--environment", options.environment);
  for (const group of options.groups ?? []) push("--group", group);
  for (const module of options.modules ?? []) push("--module", module);
  argv.push(...(options.patterns ?? []));
  return argv;
}

/** The folders and files the run writes, which must never make a rerun. */
function writtenPaths(options: RunWatchOptions): string[] {
  const written = [options.cacheDir];
  if (options.builderOutDir) {
    written.push(resolve(options.projectRoot, options.builderOutDir));
  }
  for (const spec of options.formatSpecs) {
    const file = resolve(options.cwd, spec.path);
    const folder = dirname(file);
    // The file itself always; its folder only when that is not the project (or above it).
    const fromRoot = relative(options.projectRoot, folder);
    written.push(file, ...(fromRoot.length > 0 && !fromRoot.startsWith("..") && !isAbsolute(fromRoot) ? [folder] : []));
  }
  return written;
}

/**
 * `autometa run --watch` on the standalone runtime (D-152): starts the supervisor, which watches the project folder and the
 * keyboard and starts every run, the first and each rerun, as `autometa run` in a fresh process. Resolves with the last run's
 * counts when `q` or Ctrl-C ends the watch.
 *
 * @throws WatchError (AM3510) when the project folder cannot be watched.
 */
export async function runWatch(watch: RunWatchOptions): Promise<RunCommandResult> {
  const stdout = watch.stdout ?? process.stdout;
  const write = watch.write ?? ((line: string): void => console.log(line));
  const rules = { root: watch.projectRoot, configFile: watch.configPath, ignore: writtenPaths(watch) };
  const classify = createTriggerFilter(rules);
  const ignored = createIgnoredFilter(rules);
  const projectRoot = watch.projectRoot;
  // Each watch has a session of its own, which the runs it starts keep their records under; the record of a watch that was killed
  // is left behind, and the next watch clears the ones a day old.
  const session = newWatchSession();
  await removeStaleWatchSessions(watch.cacheDir);

  const supervisor = createSupervisor({
    root: projectRoot,
    isTrigger: (file) => classify(file) !== undefined,
    // The folders the watch ignores (the cache, what a run writes, node_modules, .git) are not scanned or watched at all.
    watcher: (onChange, onError) => watchFolder(projectRoot, onChange, onError, { ignore: ignored }),
    run: (watch.startRun ?? startRunChild)({ argv: watchChildArgv(watch.options), cwd: watch.cwd, session, entry: watch.entry }),
    keys: terminalKeys(watch.stdin ?? process.stdin),
    exists: (file) => existsSync(resolve(projectRoot, file)),
    output: {
      line: write,
      clear: () => {
        stdout.write("\u001b[2J\u001b[3J\u001b[H");
      },
    },
    terminal: stdout.isTTY === true,
  });

  const onSignal = (): void => supervisor.interrupt();
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    const outcome = await supervisor.done;
    const counts = outcome.last?.report?.summary ?? {};
    const failed = (outcome.last?.exitCode ?? 0) !== 0;
    return {
      success: outcome.exitCode === 130 ? false : !failed,
      exitCode: outcome.exitCode,
      total: counts.total ?? 0,
      passed: counts.passed ?? 0,
      failed: counts.failed ?? 0,
      skipped: counts.skipped ?? 0,
      pending: counts.pending ?? 0,
      inconclusive: counts.inconclusive ?? 0,
      judgeError: counts.judgeError ?? 0,
      budgetExceeded: counts.budgetExceeded ?? 0,
      flaky: counts.flaky ?? 0,
      held: counts.held ?? 0,
      notSelected: counts.notSelected ?? 0,
      durationMs: counts.durationMs ?? 0,
      scenarios: [],
    };
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await removeWatchSession(watch.cacheDir, session);
  }
}
