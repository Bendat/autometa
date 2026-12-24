import { isAutometaMediaType } from "../media-types.js";
import type {
  ScenarioView,
  ViewAttempt,
  ViewError,
  ViewItem,
  ViewLogEntry,
} from "../view/types.js";
import { codeFrameLines } from "./code-frame.js";
import { Headings } from "./headings.js";
import { isNotSelected } from "./selection.js";
import { colorSupported, createStyle, formatBytes, formatDuration } from "./style.js";

/** Which log entries a scenario that passed shows. A scenario that did not pass always shows all of its entries. */
export type TerminalLogs = "auto" | "all" | "failed";

export interface TerminalReportOptions {
  /** Writes one line, without its line end. The report calls it once for every line, so a caller can count them. */
  readonly write: (line: string) => void;
  /** Colour on or off. Defaults to what the terminal the process writes to supports (`NO_COLOR`, a pipe). */
  readonly color?: boolean;
  /**
   * `auto` (the default): a scenario that passed shows the console's entries and the `warn` and `error` ones; `log`'s
   * own `info` and `debug` entries are for the report and for a failure. `all` shows every entry of every scenario,
   * `failed` only those of scenarios that did not pass.
   */
  readonly logs?: TerminalLogs;
  /**
   * `project` (the default) hides the frames that are Node's or Autometa's and says how many it hid. `full` prints
   * every frame. Defaults to `full` when the environment variable `AUTOMETA_STACK` is `full`.
   */
  readonly stack?: "project" | "full";
  /** The text of a file, named as in the view (relative to the project root), for the code frame. Without it none is printed. */
  readonly readSource?: (file: string) => string | undefined;
  /**
   * How many attempts a scenario may make in all (`test.retries` plus one). The events say how many a scenario made,
   * not how many it was allowed, so the host that knows its configuration passes it, and a flaky pass reads
   * `passed on attempt 2 of 3`. Without it the line says `passed on attempt 2`.
   */
  readonly attemptsAllowed?: number;
  /**
   * Called for each scenario below its headings, before its line is written. What it returns is called after the
   * scenario's last line, so a host can put something around the lines of one scenario, such as a CI log group.
   */
  readonly aroundScenario?: (scenario: WrittenScenario) => (() => void) | undefined;
}

/** What a host knows about a scenario that the view does not carry. */
export interface ScenarioPlace {
  /**
   * The project the scenario ran in (`chromium`), for a host that runs the same features in several. It is written dim
   * after the scenario's name, so the lines of two projects can be told apart. Leave it out when the run has one.
   */
  readonly project?: string;
  /**
   * How many attempts this scenario may make in all (`test.retries` plus one), when the host knows it for the scenario and
   * not for the run. It replaces the report's `attemptsAllowed` for this scenario.
   */
  readonly attemptsAllowed?: number;
}

/** A scenario as the report is about to write it: what {@link TerminalReportOptions.aroundScenario} is told. */
export interface WrittenScenario {
  readonly view: ScenarioView;
  /** How its line is marked: its status, or `held` for a failure a quarantine entry holds. */
  readonly status: ViewAttempt["status"] | "held";
  /** The attempt its lines are drawn from. */
  readonly attempt?: ViewAttempt;
}

export interface TerminalReport {
  /** Writes a scenario: its headings if they are new, then its line, then what is wrong with it if anything is. */
  scenario(view: ScenarioView, place?: ScenarioPlace): void;
  /** Writes a line that belongs to no scenario, as it is. */
  note(line: string): void;
  /**
   * Writes something that failed outside any scenario (a feature that could not load): a red mark and its name, with the
   * error under it as a step's error is. The next scenario writes its headings again.
   */
  failure(name: string, error: ViewError): void;
  /** Ends the report: the next scenario writes its headings again. */
  end(): void;
}

const STACK_LIMIT = 8;
const STACK_HINT = "AUTOMETA_STACK=full";

type Status = ViewAttempt["status"];

/** What the mark of a status looks like, before colour. */
const MARKS: Readonly<Record<Status | "held", string>> = {
  passed: "✓",
  failed: "✗",
  skipped: "○",
  pending: "◌",
  inconclusive: "?",
  "judge-error": "!",
  "budget-exceeded": "◔",
  running: "…",
  held: "◇",
};

function stackFromEnvironment(): "project" | "full" {
  const env = typeof process !== "undefined" ? process.env : undefined;
  return env?.["AUTOMETA_STACK"] === "full" ? "full" : "project";
}

function isNoVerdict(status: Status): boolean {
  return status === "inconclusive" || status === "judge-error" || status === "budget-exceeded";
}

/** A status that is a problem to look at: everything but a pass and the two that say nothing ran. */
function isProblem(status: Status): boolean {
  return status !== "passed" && status !== "skipped" && status !== "pending";
}

/**
 * The attempt a view is drawn from: the last, or for a repeated scenario the last attempt of the first repetition that did
 * not pass (an attempt a retry cleared is not a failure of the repetition).
 */
function representativeAttempt(view: ScenarioView): ViewAttempt | undefined {
  if (view.outcome?.repeat) {
    const { attempts } = view;
    // An attempt ends its repetition when the next one is the first of another repetition (or there is no next one).
    const endsRepetition = (attempt: ViewAttempt, at: number): boolean => {
      const next = attempts[at + 1];
      return next === undefined || next.repeat?.index !== attempt.repeat?.index;
    };
    return (
      attempts.find((attempt, at) => isProblem(attempt.status) && endsRepetition(attempt, at)) ??
      attempts[attempts.length - 1]
    );
  }
  return view.attempts[view.attempts.length - 1];
}

/** What an attempt shows under its line: its steps, its error or its entries. A scenario that passed shows nothing. */
function hasBlockOf(attempt: ViewAttempt, status: Status): boolean {
  return status !== "passed" && (attempt.items.length > 0 || attempt.error !== undefined || attempt.logs.length > 0);
}

/** `method: voucher · amount: 5`. */
function joinValues(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}: ${value}`)
    .join(" · ");
}

/**
 * `Scenario: name`. A host that draws a test from what it knows of it (a plain Playwright test has no Gherkin) has no keyword
 * to give, and the line is the name alone.
 */
function labelOf(keyword: string, name: string): string {
  return keyword.length > 0 ? `${keyword}: ${name}` : name;
}

function firstLine(text: string): string {
  const [first = ""] = text.split("\n");
  return first;
}

function visibleAttachments(item: ViewItem): ViewItem["attachments"] {
  return item.attachments.filter((attachment) => !isAutometaMediaType(attachment.mediaType));
}

/** What the failure of an item or an attempt is called in one line: the error's own first line. */
function summaryOf(error: ViewError | undefined): string | undefined {
  if (!error) {
    return undefined;
  }
  return firstLine(error.message).length > 0 ? firstLine(error.message) : error.name;
}

/**
 * The one place a scenario is laid out for a terminal. The standalone runtime and the Playwright reporter both call
 * it, so what a run prints reads the same under either.
 *
 * A scenario that passed is one line. One that did not pass shows its steps in order, and the error under the step
 * that failed. Nothing is held back: each call writes at once.
 */
export function createTerminalReport(options: TerminalReportOptions): TerminalReport {
  const style = createStyle(options.color ?? colorSupported());
  const logs: TerminalLogs = options.logs ?? "auto";
  const stackMode = options.stack ?? stackFromEnvironment();
  const write = options.write;
  const headings = new Headings(write, style);

  const indentOf = (depth: number): string => "  ".repeat(depth);

  const writeIndented = (indent: string, lines: readonly string[]): void => {
    for (const line of lines) {
      write(line.length > 0 ? `${indent}${line}` : "");
    }
  };

  const markOf = (status: Status | "held"): string => {
    const mark = MARKS[status];
    switch (status) {
      case "passed":
        return style.green(mark);
      case "skipped":
      case "pending":
      case "running":
        return style.dim(mark);
      default:
        return style.red(mark);
    }
  };

  const entryLines = (entry: ViewLogEntry): string[] => {
    const lines = entry.text.split("\n");
    if (entry.level === "warn" || entry.level === "error") {
      const word = entry.level === "warn" ? style.yellow("warn ") : style.red("error");
      return lines.map((line, index) => (index === 0 ? `${word} ${line}` : `      ${line}`));
    }
    return entry.level === "debug" ? lines.map((line) => style.dim(line)) : lines;
  };

  const attachmentLine = (attachment: ViewItem["attachments"][number]): string => {
    const name = attachment.name ?? attachment.fileName ?? attachment.mediaType;
    return style.dim(`attached ${name} (${attachment.mediaType}, ${formatBytes(attachment.bytes)})`);
  };

  const locationText = (location: { file: string; line: number; column?: number }, withColumn: boolean): string =>
    `${location.file}:${location.line}${withColumn && location.column !== undefined ? `:${location.column}` : ""}`;

  /** The error: its first line in red, the rest of the message, then where it came from and the stack. */
  const errorLines = (error: ViewError, item: ViewItem | undefined): string[] => {
    const lines: string[] = [];
    const [first = "", ...rest] = error.message.split("\n");
    lines.push(style.red(first.length > 0 ? `${error.name}: ${first}` : error.name), ...rest);

    const tail: string[] = [];
    const where = error.location ?? undefined;
    const definition = where === undefined ? item?.definition : undefined;
    if (where) {
      tail.push(style.dim(locationText(where, true)));
    } else if (definition) {
      tail.push(style.dim(`Step definition ${locationText(definition, false)}`));
    }
    const target = where ?? definition;
    const source = target ? options.readSource?.(target.file) : undefined;
    if (target && source !== undefined) {
      tail.push(...codeFrameLines(source, target.line, target.column));
    }

    const hidden = error.frames.filter((frame) => frame.framework);
    if (stackMode === "full") {
      tail.push(...error.frames.map((frame) => style.dim(frame.text)));
    } else {
      const own = error.frames.filter((frame) => !frame.framework).slice(where ? 1 : 0);
      tail.push(...own.slice(0, STACK_LIMIT).map((frame) => style.dim(frame.text)));
      if (own.length > STACK_LIMIT) {
        tail.push(style.dim(`… ${own.length - STACK_LIMIT} more`));
      }
      if (hidden.length > 0) {
        const noun = hidden.length === 1 ? "frame" : "frames";
        tail.push(style.dim(`${hidden.length} ${noun} inside Autometa hidden (${STACK_HINT} shows them)`));
      }
    }
    if (tail.length > 0) {
      lines.push("", ...tail);
    }
    return lines;
  };

  const entryVisibleOnPass = (entry: ViewLogEntry): boolean => {
    if (logs === "all") {
      return true;
    }
    if (logs === "failed") {
      return false;
    }
    return entry.source === "console" || entry.level === "warn" || entry.level === "error";
  };

  /** What goes under an item: its entries and attachments, then its error. */
  const bodyLines = (item: ViewItem, entries: readonly ViewLogEntry[], withError: boolean): string[] => {
    const lines: string[] = [];
    for (const entry of entries) {
      lines.push(...entryLines(entry));
    }
    lines.push(...visibleAttachments(item).map(attachmentLine));
    if (withError && item.error) {
      if (lines.length > 0) {
        lines.push("");
      }
      lines.push(...errorLines(item.error, item));
    }
    return lines;
  };

  const itemLabel = (item: ViewItem): string =>
    item.kind === "step" ? `${(item.keyword ?? "").trimEnd()} ${item.text}`.trimStart() : item.text;

  const writeBlock = (attempt: ViewAttempt, indent: string): void => {
    for (const item of attempt.items) {
      const body = bodyLines(item, item.logs, true);
      if (item.kind === "hook" && item.status !== "failed" && body.length === 0) {
        // A hook that passed and has nothing to show is not printed.
        continue;
      }
      const label = `${markOf(item.status)} ${itemLabel(item)}`;
      if (item.status === "skipped") {
        write(`${indent}${style.dim(`${MARKS.skipped} ${itemLabel(item)}`)}`);
      } else if (item.status === "failed" && item.location) {
        write(`${indent}${label}  ${style.dim(locationText(item.location, false))}`);
      } else {
        write(`${indent}${label}`);
      }
      writeIndented(`${indent}    `, body);
    }
    const owned: string[] = [];
    for (const entry of attempt.logs) {
      owned.push(...entryLines(entry));
    }
    if (attempt.error) {
      if (owned.length > 0) {
        owned.push("");
      }
      owned.push(...errorLines(attempt.error, undefined));
    }
    writeIndented(indent, owned);
  };

  /** What a scenario that passed shows: the entries `logs` lets through, each under the item that wrote it. */
  const writePassedEntries = (attempt: ViewAttempt, indent: string): void => {
    for (const item of attempt.items) {
      const entries = item.logs.filter(entryVisibleOnPass);
      if (entries.length === 0) {
        continue;
      }
      write(`${indent}${style.dim(itemLabel(item))}`);
      writeIndented(`${indent}    `, bodyLines({ ...item, attachments: [] }, entries, false));
    }
    writeIndented(
      indent,
      attempt.logs.filter(entryVisibleOnPass).flatMap((entry) => entryLines(entry))
    );
  };

  /**
   * The words after the scenario's name: what the outcome adds to its status. Every qualifier of the outcome is written
   * here, in one place: a repeated scenario (`repeat`) and a held quarantine (`quarantine`) are drawn from the outcome
   * the moment a runtime produces one, so a feature that adds an outcome adds no layout of its own.
   */
  const qualifiers = (
    view: ScenarioView,
    attempt: ViewAttempt | undefined,
    status: Status,
    attemptsAllowed: number | undefined
  ): string[] => {
    const parts: string[] = [];
    const { outcome } = view;
    if (outcome?.quarantine?.state === "held") {
      const { reason, owner, since } = outcome.quarantine;
      parts.push(`quarantined: ${reason}, ${owner}, since ${since}`);
    }
    if (outcome?.quarantine?.state === "passed" && status === "passed") {
      // The entry has nothing left to hold (D-129 item 3). Under `--strict` the scenario fails instead, and its error says so.
      parts.push("AM7005: its quarantine entry holds nothing: remove it");
    }
    if (outcome?.flaky && outcome.repeat) {
      // Which attempt passed is a question for each repetition, and the counts that follow say how many there were.
      parts.push("flaky");
    } else if (outcome?.flaky) {
      const last = view.attempts[view.attempts.length - 1];
      const passedOn = (last?.attempt ?? outcome.attempts - 1) + 1;
      const allowed = attemptsAllowed;
      parts.push(`flaky: passed on attempt ${passedOn}${allowed !== undefined && allowed >= passedOn ? ` of ${allowed}` : ""}`);
    }
    // A repetition that ended skipped or pending ended the scenario with the rest not run: there is no count to give.
    if (outcome?.repeat && (status === "passed" || isProblem(status))) {
      const { of, passed, failed, other } = outcome.repeat;
      parts.push(failed === 0 && other === 0 ? `${passed} of ${of} passed` : `${failed + other} of ${of} failed`);
    }
    if (isNotSelected(view)) {
      parts.push("not selected");
    } else if (attempt?.reason !== undefined && (status === "skipped" || status === "pending")) {
      parts.push(`${status}: ${attempt.reason}`);
    }
    return parts;
  };

  const earlierAttempts = (view: ScenarioView, shown: ViewAttempt | undefined): string[] => {
    if (view.outcome?.repeat || shown === undefined) {
      return [];
    }
    return view.attempts
      .slice(0, view.attempts.indexOf(shown))
      .filter((attempt) => attempt.status !== "passed")
      .map((attempt) => {
        const failed = attempt.items.find((item) => item.error !== undefined)?.error ?? attempt.error;
        const why = summaryOf(failed);
        return style.dim(`attempt ${attempt.attempt + 1} ${attempt.status}${why !== undefined ? `: ${why}` : ""}`);
      });
  };

  /** A scenario's own lines: everything below its headings. */
  const writeScenario = (
    view: ScenarioView,
    place: ScenarioPlace | undefined,
    indent: string,
    attempt: ViewAttempt | undefined,
    status: Status,
    held: boolean
  ): void => {
    const problem = isProblem(status) && !held;

    // A row of an outline has the outline's name, so a line without its values could not be told from its neighbours.
    // A row that shows a block has its values on a line of their own (below); every other row says them here.
    const given = view.example?.values;
    const values = given !== undefined && Object.keys(given).length > 0 ? given : undefined;
    const showsBlock = attempt !== undefined && hasBlockOf(attempt, status);
    const rowValues = values !== undefined && !showsBlock ? ` ${style.dim(`[${joinValues(values)}]`)}` : "";
    const heading = labelOf(view.keyword, view.name);
    const title = problem ? style.bold(heading) : status === "passed" ? heading : style.dim(heading);
    const project = place?.project !== undefined && place.project.length > 0 ? ` ${style.dim(`[${place.project}]`)}` : "";
    const verdict = isNoVerdict(status) ? ` ${style.red(`[${status}]`)}` : "";
    const notes = qualifiers(view, attempt, status, place?.attemptsAllowed ?? options.attemptsAllowed);
    const suffix = notes.length > 0 ? ` ${style.dim(notes.map((note) => `(${note})`).join(" "))}` : "";
    // A duration of exactly nothing is a scenario that was never run: there is no time to show.
    const duration =
      attempt?.durationMs !== undefined && attempt.durationMs > 0 ? ` ${style.dim(`(${formatDuration(attempt.durationMs)})`)}` : "";
    write(`${indent}${markOf(held ? "held" : status)} ${title}${project}${rowValues}${verdict}${suffix}${duration}`);

    writeIndented(`${indent}  `, earlierAttempts(view, attempt));
    if (!attempt) {
      return;
    }
    const hasBlock = hasBlockOf(attempt, status);
    if (!hasBlock) {
      if (status === "passed") {
        writePassedEntries(attempt, `${indent}  `);
      }
      return;
    }
    if (values !== undefined) {
      write(`${indent}  ${style.dim(joinValues(values))}`);
    }
    writeBlock(attempt, `${indent}  `);
  };

  return {
    scenario(view, place) {
      const depth = headings.enter(view);
      const attempt = representativeAttempt(view);
      const status: Status = view.outcome?.status ?? attempt?.status ?? "running";
      const held = view.outcome?.quarantine?.state === "held";
      const close = options.aroundScenario?.({ view, status: held ? "held" : status, ...(attempt ? { attempt } : {}) });
      writeScenario(view, place, indentOf(depth), attempt, status, held);
      close?.();
    },
    note(line) {
      write(line);
    },
    failure(name, error) {
      write(`${style.red(MARKS.failed)} ${style.bold(name)}`);
      writeIndented("  ", errorLines(error, undefined));
      headings.reset();
    },
    end() {
      headings.reset();
    },
  };
}
