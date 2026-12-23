import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import {
  createTerminalReport,
  formatSummaryLine,
  isNotSelected,
  type TerminalLogs,
  type TerminalReport,
} from "@autometa/messages/terminal";
import type { ScenarioView, ViewAttempt } from "@autometa/messages/view";
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult, TestStep } from "@playwright/test/reporter";

import {
  keyOf,
  readView,
  reconcile,
  relativiserFor,
  viewErrorOf,
  viewFromPlaywright,
  withConsole,
  withoutOwnHooks,
  type ConsoleLine,
  type Relativise,
  type StepKey,
} from "./from-playwright";

/**
 * Autometa's reporter for Playwright (D-136). It prints what the standalone runtime prints, through the same renderer, as
 * each test ends: a scenario that passed is one line, one that did not pass lists its steps with the error under the step
 * that failed. List it in the config, beside Playwright's own reporters if you like:
 *
 * ```ts
 * reporter: [["@autometa/playwright-loader/reporter"], ["html"]],
 * ```
 *
 * It prints to the terminal (`printsToStdio()` is `true`), so Playwright adds no terminal reporter of its own: it takes the
 * place of `list`, `line` and `dot`. `html`, `junit`, `json`, `blob` and trace recording need nothing from it.
 */

export interface AutometaReporterOptions {
  /** Which log entries a scenario that passed shows: `auto` (the default), `all` or `failed`. The same option as `createTerminalReport`'s. */
  readonly logs?: TerminalLogs;
  /** `project` (the default) hides the frames of Node and of Autometa; `full` prints every frame. `AUTOMETA_STACK=full` does the same. */
  readonly stack?: "project" | "full";
  /** Colour on or off. Defaults to what the terminal supports (`NO_COLOR`, a pipe). */
  readonly color?: boolean;
  /**
   * List the scenarios the tag filter left out, as `autometa run --verbose` does on the standalone runtime. Off by
   * default: the summary line counts them either way.
   */
  readonly notSelected?: boolean;
  /**
   * The folder the feature and step files in a scenario's view are written relative to, to read the source for a code frame.
   * Defaults to the folder of the Playwright config, then the folder Playwright runs in.
   */
  readonly root?: string;
  /** Writes one line, without its line end. Defaults to standard output. For a test or a custom destination. */
  readonly write?: (line: string) => void;
  /** Where a line Playwright captured from standard error, outside any test, goes. Defaults to standard error (or to `write`, when that is given). */
  readonly writeError?: (line: string) => void;
  /** The text of a file named as in a view, for the code frame. Defaults to reading it from `root`. */
  readonly readSource?: (file: string) => string | undefined;
}

/** What the reporter keeps for each result that is running: the steps that are open, and the console lines of the test so far. */
interface RunState {
  readonly open: TestStep[];
  readonly occurrences: Map<TestStep, number>;
  readonly seen: Map<string, number>;
  readonly lines: ConsoleLine[];
  readonly partial: { stdout: string; stderr: string };
}

/** An attempt Playwright will retry: held back, so the retry's block can say what happened to it in one line. */
interface Held {
  readonly test: TestCase;
  readonly attempts: readonly ViewAttempt[];
  readonly view: ScenarioView;
}

const LINE_END = /\r?\n/u;

const stdoutLine = (line: string): void => void process.stdout.write(`${line}\n`);
const stderrLine = (line: string): void => void process.stderr.write(`${line}\n`);

/** Whether Playwright will run a test again after this result: it failed or timed out, and has retries left. */
function willRetry(test: TestCase, result: TestResult): boolean {
  return (
    result.status !== test.expectedStatus && result.status !== "skipped" && result.status !== "interrupted" && result.retry < test.retries
  );
}

export default class AutometaReporter implements Reporter {
  private report: TerminalReport | undefined;
  private root = process.cwd();
  private projects = 1;
  private readonly runs = new WeakMap<TestResult, RunState>();
  private readonly held = new Map<string, Held>();
  private readonly counts = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    inconclusive: 0,
    judgeError: 0,
    budgetExceeded: 0,
    held: 0,
    interrupted: 0,
    notSelected: 0,
  };
  private readonly options: AutometaReporterOptions;
  private relative: Relativise = relativiserFor(process.cwd());

  constructor(options: AutometaReporterOptions = {}) {
    this.options = options;
  }

  printsToStdio(): boolean {
    return true;
  }

  onBegin(config: FullConfig, suite: Suite): void {
    this.root = this.options.root ?? (config.configFile ? dirname(config.configFile) : process.cwd());
    this.relative = relativiserFor(this.root);
    this.projects = new Set(suite.allTests().map((test) => test.parent.project()?.name ?? "")).size;
    this.report = createTerminalReport({
      write: this.options.write ?? stdoutLine,
      ...(this.options.color !== undefined ? { color: this.options.color } : {}),
      ...(this.options.logs !== undefined ? { logs: this.options.logs } : {}),
      ...(this.options.stack !== undefined ? { stack: this.options.stack } : {}),
      readSource: this.options.readSource ?? ((file) => this.sourceOf(file)),
    });
  }

  onTestBegin(_test: TestCase, result: TestResult): void {
    this.stateOf(result);
  }

  onStepBegin(_test: TestCase, result: TestResult, step: TestStep): void {
    const state = this.stateOf(result);
    if (step.category === "test.step" && step.location !== undefined) {
      const place = `${step.location.file}:${step.location.line}`;
      const before = state.seen.get(place) ?? 0;
      state.seen.set(place, before + 1);
      state.occurrences.set(step, before);
    }
    state.open.push(step);
  }

  onStepEnd(_test: TestCase, result: TestResult, step: TestStep): void {
    const state = this.stateOf(result);
    // What a step wrote without a line end is its own: it ends with the step.
    this.flush(state);
    const at = state.open.lastIndexOf(step);
    if (at >= 0) {
      state.open.splice(at, 1);
    }
  }

  onStdOut(chunk: string | Buffer, test?: TestCase, result?: TestResult): void {
    this.console("info", chunk, test, result);
  }

  onStdErr(chunk: string | Buffer, test?: TestCase, result?: TestResult): void {
    this.console("warn", chunk, test, result);
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const state = this.stateOf(result);
    this.flush(state);
    this.runs.delete(result);

    const carried = readView(result);
    const base = reconcile(carried ?? viewFromPlaywright(test, result, this.relative), test, result, this.relative);
    const view = withoutOwnHooks(withConsole(base, state.lines), this.root);

    // Attempts count across Playwright's retries, as they do across Autometa's own.
    const earlier = this.held.get(test.id)?.attempts ?? [];
    const attempts = [...earlier, ...view.attempts.map((attempt, index) => ({ ...attempt, attempt: earlier.length + index }))];
    if (willRetry(test, result)) {
      this.held.set(test.id, { test, attempts, view });
      return;
    }
    this.held.delete(test.id);
    this.print(test, this.merged(view, attempts, earlier.length, test), result.status);
  }

  onEnd(result: FullResult): void {
    // A test whose retry never came (the run was stopped): its failure is still printed.
    for (const held of [...this.held.values()]) {
      this.print(held.test, this.merged(held.view, held.attempts, 0, held.test), "failed");
    }
    this.held.clear();
    this.report?.end();
    (this.options.write ?? stdoutLine)(
      formatSummaryLine(
        { ...this.counts, durationMs: result.duration },
        this.options.color !== undefined ? { color: this.options.color } : {}
      )
    );
  }

  onError(error: TestError): void {
    this.reportOf().failure("Error outside any test", viewErrorOf(error, this.relative));
  }

  // ---- internals -----------------------------------------------------------------------------------------------------

  private reportOf(): TerminalReport {
    if (this.report === undefined) {
      // Playwright always calls `onBegin` first; a reporter that is driven without it still prints.
      this.report = createTerminalReport({
        write: this.options.write ?? stdoutLine,
        ...(this.options.color !== undefined ? { color: this.options.color } : {}),
        readSource: this.options.readSource ?? ((file) => this.sourceOf(file)),
      });
    }
    return this.report;
  }

  private stateOf(result: TestResult): RunState {
    let state = this.runs.get(result);
    if (state === undefined) {
      state = { open: [], occurrences: new Map(), seen: new Map(), lines: [], partial: { stdout: "", stderr: "" } };
      this.runs.set(result, state);
    }
    return state;
  }

  /** The steps that are open, innermost first, as a view can find them. */
  private chainOf(state: RunState): StepKey[] {
    const chain: StepKey[] = [];
    for (let at = state.open.length - 1; at >= 0; at -= 1) {
      const step = state.open[at];
      const key = step === undefined ? undefined : keyOf(step, state.occurrences.get(step) ?? 0);
      if (key !== undefined) {
        chain.push(key);
      }
    }
    return chain;
  }

  private addLines(state: RunState, level: ConsoleLine["level"], lines: readonly string[]): void {
    const chain = this.chainOf(state);
    const at = Date.now();
    for (const text of lines) {
      state.lines.push({ chain, level, text, at });
    }
  }

  /** Lines a test wrote without finishing them are written as they are when the step (or the test) ends. */
  private flush(state: RunState): void {
    for (const [stream, level] of [["stdout", "info"] as const, ["stderr", "warn"] as const]) {
      if (state.partial[stream].length > 0) {
        this.addLines(state, level, [state.partial[stream]]);
        state.partial[stream] = "";
      }
    }
  }

  private console(level: ConsoleLine["level"], chunk: string | Buffer, test: TestCase | undefined, result: TestResult | undefined): void {
    // Playwright's workers colour what a test writes (`console.log("a", 1)` has the 1 in yellow). The standalone runtime's console
    // lines are plain, and colour means status here (D-133 item 9), so a line is its text.
    const text = stripVTControlCharacters(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    if (test === undefined || result === undefined) {
      // Not a test's: a global setup, a web server. Written at once, as it came.
      const write =
        level === "warn" ? (this.options.writeError ?? (this.options.write === undefined ? stderrLine : this.options.write)) : (this.options.write ?? stdoutLine);
      for (const line of text.replace(/\r?\n$/u, "").split(LINE_END)) {
        write(line);
      }
      return;
    }
    const state = this.stateOf(result);
    const stream = level === "info" ? "stdout" : "stderr";
    const parts = `${state.partial[stream]}${text}`.split(LINE_END);
    // What follows the last line end is a line that has not ended yet.
    state.partial[stream] = parts.pop() ?? "";
    this.addLines(state, level, parts);
  }

  /** The view with every attempt Playwright made, and the outcome over all of them. */
  private merged(view: ScenarioView, attempts: readonly ViewAttempt[], earlier: number, test: TestCase): ScenarioView {
    const last = attempts[attempts.length - 1];
    // An attempt that never ended (`running`) is one the run left behind: a failure.
    const ended = last?.status === "running" ? "failed" : last?.status;
    const status = view.outcome?.status ?? ended ?? "passed";
    const earlierFailed = attempts.slice(0, earlier).some((attempt) => attempt.status !== "passed" && attempt.status !== "skipped");
    const flaky = status === "passed" && (view.outcome?.flaky === true || earlierFailed || test.outcome() === "flaky");
    return {
      ...view,
      attempts: [...attempts],
      outcome: {
        ...view.outcome,
        status,
        attempts: (view.outcome?.attempts ?? view.attempts.length) + earlier,
        ...(flaky ? { flaky: true as const } : {}),
      },
    };
  }

  private print(test: TestCase, view: ScenarioView, status: TestResult["status"]): void {
    const project = this.projects > 1 ? test.parent.project()?.name : undefined;
    const notSelected = isNotSelected(view);
    if (notSelected) {
      this.counts.notSelected += 1;
      if (!this.options.notSelected) {
        return;
      }
    }
    this.reportOf().scenario(view, {
      ...(project !== undefined && project.length > 0 ? { project } : {}),
      attemptsAllowed: test.retries + 1,
    });
    if (notSelected) {
      return;
    }
    this.counts.total += 1;
    if (status === "interrupted") {
      this.counts.interrupted += 1;
      return;
    }
    // What the scenario ended as, counted as the standalone runtime counts it. A test Playwright expected to fail (`test.fail()`)
    // that did is a pass.
    const ended = view.outcome?.status ?? "passed";
    // A scenario a quarantine entry holds keeps the status it had and is counted as held, not as what it would have been: the
    // run does not fail for it. The executor ends its host test skipped.
    if (view.outcome?.quarantine?.state === "held" && ended !== "passed" && ended !== "skipped" && ended !== "pending") {
      this.counts.held += 1;
      return;
    }
    const counted = ended !== "passed" && ended !== "skipped" && ended !== "pending" && test.outcome() === "expected" ? "passed" : ended;
    switch (counted) {
      case "passed":
        this.counts.passed += 1;
        break;
      case "skipped":
        this.counts.skipped += 1;
        break;
      case "pending":
        this.counts.pending += 1;
        break;
      case "inconclusive":
        this.counts.inconclusive += 1;
        break;
      case "judge-error":
        this.counts.judgeError += 1;
        break;
      case "budget-exceeded":
        this.counts.budgetExceeded += 1;
        break;
      default:
        this.counts.failed += 1;
    }
  }

  /**
   * The text of a file of the view. An absolute path (a failure in a sibling package's shared steps, outside the root) is read
   * as it is; a relative one is read from the folder it is relative to, which is the config's unless `root` says another.
   */
  private sourceOf(file: string): string | undefined {
    for (const folder of [this.root, process.cwd()]) {
      try {
        return readFileSync(resolve(folder, file), "utf8");
      } catch {
        // Not there: try the next folder.
      }
    }
    return undefined;
  }
}
