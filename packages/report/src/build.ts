import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { REPORT_ACCENTS, type ReportAccent } from "@autometa/config";
import type { Diagnostic } from "@autometa/errors";
import { parseNdjson } from "@autometa/messages";
import type { Envelope } from "@cucumber/messages";

import {
  AM3401,
  AM3402,
  AM3403,
  AM3404,
  AM3405,
  AM3406,
  AM3407,
  AM3408,
  AM3409,
  AM3413,
  AM3414,
  ReportError,
  causeText,
} from "./errors.js";
import { replaceFile } from "./replace-file.js";
import {
  CoverageReadError,
  readCoverage,
  type CoverageDoc,
} from "./model/coverage.js";
import {
  CombineError,
  combineRuns,
  type Shard,
} from "./model/combine.js";
import {
  DEFAULT_HISTORY_LIMIT,
  forReport,
  historyBefore,
  HistoryReadError,
  markFlaky,
  mergeHistory,
  parseHistory,
  serializeHistory,
  toHistoryPoint,
  type HistoryPoint,
} from "./model/history.js";
import { withHistoryLock } from "./lock.js";
import { readPanels } from "./panels/bundle.js";
import { readRun } from "./model/ingest.js";
import {
  applyProject,
  projectFromList,
  type ProjectInput,
} from "./model/project.js";
import { parseRedacted, redactLine } from "./model/redact.js";
import { isTextMediaType } from "./model/text-type.js";
import type { ReportConfig, ReportData, Run } from "./model/types.js";

export interface BuildReportOptions {
  /**
   * The run: the path of an NDJSON file `autometa run --standalone --format messages` wrote, or its
   * envelopes (a path is relative to the working folder). Several paths are the streams of one run that
   * was split into shards: the report, and its history point, are of all of them together.
   */
  readonly messages: string | readonly string[] | readonly Envelope[];
  /** Where the report goes: one HTML file. The folder is created; an existing file is replaced. */
  readonly out: string;
  /**
   * The project's structure, to show groups and modules: a run manifest (`autometa.project/v1`) or
   * the output of `autometa list --json --groups --modules --features`, read from this path, or
   * given as an object. Messages carry none, so without it the report shows features only.
   */
  readonly project?: string | ProjectInput | undefined;
  /**
   * `<spec>.coverage.json` files `autometa coverage openapi` wrote, read from these paths (relative to
   * the working folder) or given as parsed documents. With any, the report has a Coverage tab; with
   * none, it has no such tab. The report reads these documents and never computes coverage.
   */
  readonly coverage?: readonly (string | object)[] | undefined;
  /**
   * The report's accent colour: indigo (the default), blue, cyan, ink, plum, magenta or orange. It is
   * chosen here, when the report is built, and the page offers no picker. `autometa-report` takes it
   * from `--accent`, then from `reporting.report.accent` in the project's config.
   */
  readonly accent?: ReportAccent | undefined;
  /**
   * The history file: one JSON line per run, oldest first. With it the report has a History tab and
   * trends, and the file holds this run too. A file that is not there yet is an empty history. It is
   * only read, unless `append` is set.
   */
  readonly history?: string | undefined;
  /**
   * Write this run into the history file: the file is rewritten with the run added (a run already in
   * it is replaced, not repeated) and cut to `historyLimit`. Without it the file is not touched, so
   * a pull request's report can be compared with the history of main and leave it as it was.
   */
  readonly append?: boolean | undefined;
  /** The most runs the history keeps and the report shows: the newest. Default 30. */
  readonly historyLimit?: number | undefined;
  /**
   * Panel modules to add tabs to the report: paths relative to the working folder. Each is bundled
   * (a `.ts`, `.tsx` or `.js` file with whatever it imports) and embedded, so the report is still one
   * file that fetches nothing. `autometa-report` takes them from `--panel`, then from
   * `reporting.report.panels` in the project's config.
   */
  readonly panels?: readonly string[] | undefined;
  /** Title and link templates. */
  readonly config?: Omit<ReportConfig, "accent"> | undefined;
  /** The report app's HTML, when it is not the one that ships with the package. */
  readonly template?: string | undefined;
}

export interface BuildReportResult {
  /** The absolute path written. */
  readonly out: string;
  /** The file's size in bytes. */
  readonly bytes: number;
  /** The run the report shows. */
  readonly run: Run;
  /** The history the report shows, oldest first, with this run last. Absent when none was given. */
  readonly history?: readonly HistoryPoint[] | undefined;
  /** The history file was written (`append`): the absolute path. */
  readonly historyWritten?: string | undefined;
  /** What the build did that you may not have meant (AM3414). It did it all the same. `autometa-report` prints them. */
  readonly warnings: readonly Diagnostic[];
}

/** Where the data goes in the app's HTML. */
export const DATA_MARKER = "<!--AUTOMETA_DATA-->";

const here = dirname(fileURLToPath(import.meta.url));

/** The built app's HTML: in `dist/app` of this package. */
function templatePath(): string {
  // From `dist`, `..`/`dist` is `dist` again; from `src` (tests), it is the built app. `src/app` is the unbuilt source.
  const candidates = [join(here, "..", "dist", "app", "index.html")];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new ReportError(
      AM3402,
      `The report app was not found (looked for ${candidates
        .map((path) => path.replace(/\\/g, "/"))
        .join(
          ", "
        )}). Reinstall @autometa/report, or run "pnpm --filter @autometa/report run build" in the workspace.`
    );
  }
  return found;
}

/** The text of a base64 body, or undefined when it is not base64 of UTF-8 text. */
function decodeText(body: string): string | undefined {
  const compact = body.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    return undefined;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(Buffer.from(compact, "base64"))
    );
  } catch {
    return undefined;
  }
}

/**
 * An envelope with secret-shaped values replaced. The line is redacted as written; a text-typed
 * attachment written as base64 is decoded, redacted, and encoded again, because the encoding hides
 * the value from a pattern. Binary attachments (images) are left as they are.
 */
function redactEnvelope(envelope: Envelope): Envelope {
  const line = JSON.stringify(envelope);
  const redacted = redactLine(line);
  const result =
    redacted === line ? envelope : (JSON.parse(redacted) as Envelope);
  const attachment = result.attachment;
  if (
    attachment?.contentEncoding !== "BASE64" ||
    !isTextMediaType(attachment.mediaType)
  ) {
    return result;
  }
  const text = decodeText(attachment.body);
  if (text === undefined) {
    return result;
  }
  const masked = redactLine(text);
  return masked === text
    ? result
    : {
        ...result,
        attachment: {
          ...attachment,
          body: Buffer.from(masked, "utf8").toString("base64"),
        },
      };
}

/** Envelopes with secret-shaped values replaced, as the report reads a file. */
export function redactEnvelopes(envelopes: readonly Envelope[]): Envelope[] {
  return envelopes.map(redactEnvelope);
}

/** Reads a Messages file. Every line is redacted before it is parsed, and base64 text bodies after. */
export async function readMessages(path: string): Promise<Envelope[]> {
  let text: string;
  try {
    text = await readFile(resolve(path), "utf8");
  } catch (cause) {
    throw new ReportError(
      AM3401,
      `Cannot read the run at "${path.replace(/\\/g, "/")}": ${causeText(
        cause
      )}`,
      cause
    );
  }
  try {
    return redactEnvelopes(
      parseNdjson(text.split("\n").map(redactLine).join("\n"))
    );
  } catch (cause) {
    throw new ReportError(
      AM3401,
      `"${path.replace(
        /\\/g,
        "/"
      )}" is not a Cucumber Messages file (one JSON object a line): ${
        (cause as Error).message
      }`,
      cause
    );
  }
}

/** The accent as a name this report knows, or an AM3406 error that lists the names. */
export function checkAccent(accent: string): ReportAccent {
  if (!(REPORT_ACCENTS as readonly string[]).includes(accent)) {
    throw new ReportError(
      AM3406,
      `"${accent}" is not an accent of the report. Use one of: ${REPORT_ACCENTS.join(
        ", "
      )}.`
    );
  }
  return accent as ReportAccent;
}

/**
 * Reads coverage documents: the paths of `<spec>.coverage.json` files, or documents already parsed.
 * A path is read as text and redacted like a run is, because a document names scenarios and steps.
 */
export async function readCoverageDocs(
  inputs: readonly (string | object)[]
): Promise<CoverageDoc[]> {
  const docs: CoverageDoc[] = [];
  // The resolved path of each document read from a file, to tell two of one name and basename apart.
  const paths: (string | undefined)[] = [];
  for (const [index, input] of inputs.entries()) {
    let parsed: unknown = input;
    let shown = `coverage document ${index + 1}`;
    let file = shown;
    if (typeof input === "string") {
      shown = `"${input.replace(/\\/g, "/")}"`;
      file = basename(input);
      let content: string;
      try {
        content = await readFile(resolve(input), "utf8");
      } catch (cause) {
        throw new ReportError(
          AM3404,
          `Cannot read the coverage file ${shown}: ${causeText(cause)}`,
          cause
        );
      }
      try {
        parsed = parseRedacted(redactLine(content));
      } catch (cause) {
        throw new ReportError(
          AM3404,
          `The coverage file ${shown} is not JSON: ${(cause as Error).message}`,
          cause
        );
      }
    } else {
      parsed = parseRedacted(redactLine(JSON.stringify(input)));
    }
    try {
      docs.push(readCoverage(parsed, file));
      paths.push(typeof input === "string" ? resolve(input) : undefined);
    } catch (cause) {
      if (cause instanceof CoverageReadError) {
        throw new ReportError(
          cause.reason === "version" ? AM3405 : AM3404,
          cause.reason === "version"
            ? `The coverage file ${shown} cannot be read: ${cause.message}. Write it again with the autometa that builds this report.`
            : `The coverage file ${shown} is not a coverage document: ${cause.message}.`,
          cause
        );
      }
      throw cause;
    }
  }
  return withDistinctFiles(docs, paths);
}

/**
 * Two files of one spec name and one basename (`run-a/api.coverage.json`, `run-b/api.coverage.json`) would
 * share an identity in the index and the history. Such a document is shown by the fewest trailing path
 * segments that tell it from the others, so `file` stays the name the tab shows and is unique; a document
 * whose name or basename is its own keeps the basename alone.
 */
function withDistinctFiles(
  docs: CoverageDoc[],
  paths: readonly (string | undefined)[]
): CoverageDoc[] {
  const alike = new Map<string, number[]>();
  docs.forEach((doc, at) => {
    const key = `${doc.spec.name}\u0000${doc.file}`;
    alike.set(key, [...(alike.get(key) ?? []), at]);
  });
  for (const group of alike.values()) {
    const segments = group.map((at) =>
      (paths[at] ?? "").replace(/\\/g, "/").split("/").filter(Boolean)
    );
    if (group.length < 2 || segments.some((parts) => parts.length === 0)) {
      continue;
    }
    const deepest = Math.max(...segments.map((parts) => parts.length));
    for (let depth = 2; depth <= deepest; depth += 1) {
      const shown = segments.map((parts) => parts.slice(-depth).join("/"));
      if (new Set(shown).size === group.length) {
        group.forEach((at, position) => {
          const doc = docs[at];
          if (doc !== undefined) {
            doc.file = shown[position] ?? doc.file;
          }
        });
        break;
      }
    }
  }
  return docs;
}

/**
 * Reads a history file. A file that is not there is an empty history (the first run has none). A
 * file that cannot be read, a line that is not a history point, and a point of another version are
 * errors: the history is never guessed at or half read. Every line is redacted as text first, as a
 * run is.
 */
export async function readHistoryFile(path: string): Promise<HistoryPoint[]> {
  const shown = `"${path.replace(/\\/g, "/")}"`;
  let text: string;
  try {
    text = await readFile(resolve(path), "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw new ReportError(
      AM3407,
      `Cannot read the history file ${shown}: ${causeText(cause)}`,
      cause
    );
  }
  try {
    return parseHistory(text.split("\n").map(redactLine).join("\n"));
  } catch (cause) {
    if (cause instanceof HistoryReadError) {
      throw new ReportError(
        cause.reason === "version" ? AM3408 : AM3407,
        cause.reason === "version"
          ? `The history file ${shown} cannot be read: ${cause.message}. Keep that history with the autometa that wrote it, or start a new file.`
          : `The history file ${shown} is not a history (one JSON object a line, each a run): ${cause.message}.`,
        cause
      );
    }
    throw cause;
  }
}

/** The history file with these points, written whole (to a temporary file first, so an interrupted write cannot leave half a history). */
async function writeHistoryFile(
  path: string,
  points: readonly HistoryPoint[]
): Promise<string> {
  const file = resolve(path);
  // A name of its own, so builds that write at once (in one process or two) never share a file.
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString(
    "hex"
  )}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(temporary, serializeHistory(points), "utf8");
    await replaceFile(temporary, file);
  } catch (cause) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw new ReportError(
      AM3407,
      `Cannot write the history file "${path.replace(/\\/g, "/")}": ${causeText(
        cause
      )}`,
      cause
    );
  }
  return file;
}

/** The text of `--history-limit` as a number, or an AM3409 error that quotes the text. */
export function parseHistoryLimit(text: string): number {
  if (!/^\d+$/.test(text.trim()) || Number(text) < 1) {
    throw new ReportError(
      AM3409,
      `The history limit must be a whole number of runs, 1 or more (got "${text}").`
    );
  }
  return Number(text);
}

/** The history options as they can be used: the limit, or an AM3409 error. */
export function checkHistoryOptions(
  options: Pick<BuildReportOptions, "history" | "append" | "historyLimit">
): number {
  const { history, append, historyLimit } = options;
  if (
    history === undefined &&
    (append === true || historyLimit !== undefined)
  ) {
    throw new ReportError(
      AM3409,
      `${
        append === true ? "append" : "historyLimit"
      } has nothing to apply to: give the history file (--history <file.jsonl>) as well.`
    );
  }
  if (
    historyLimit !== undefined &&
    (!Number.isInteger(historyLimit) || historyLimit < 1)
  ) {
    throw new ReportError(
      AM3409,
      `The history limit must be a whole number of runs, 1 or more (got ${String(
        historyLimit
      )}).`
    );
  }
  return historyLimit ?? DEFAULT_HISTORY_LIMIT;
}

/**
 * A warning when the run to append is of another environment than the newest run the file holds. Only a warning: an
 * environment is also a profile (`ci`, `nightly`), and two of those may well share a history. A side that records none
 * says nothing to differ from.
 */
function environmentWarnings(
  existing: readonly HistoryPoint[],
  point: HistoryPoint,
  history: string
): Diagnostic[] {
  let latest: HistoryPoint | undefined;
  for (const each of existing) {
    if (latest === undefined || each.at >= latest.at) {
      latest = each;
    }
  }
  if (
    point.environment === undefined ||
    latest?.environment === undefined ||
    latest.environment === point.environment
  ) {
    return [];
  }
  return [
    {
      code: AM3414,
      severity: "warning",
      message: `This run was in the environment "${
        point.environment
      }", and the latest run in the history file "${history.replace(
        /\\/g,
        "/"
      )}" was in "${
        latest.environment
      }". It is appended all the same, and their scenarios are compared. For two kinds of test, keep a history file for each.`,
    },
  ];
}

async function readProject(
  project: string | ProjectInput
): Promise<ProjectInput> {
  if (typeof project !== "string") {
    return project;
  }
  const shown = project.replace(/\\/g, "/");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(resolve(project), "utf8"));
  } catch (cause) {
    throw new ReportError(
      AM3403,
      `Cannot read the project file "${shown}": ${(cause as Error).message}`,
      cause
    );
  }
  const document = parsed as {
    schema?: unknown;
    nodes?: unknown;
    groups?: unknown;
  } | null;
  if (Array.isArray(document?.nodes)) {
    return parsed as ProjectInput;
  }
  if (
    document?.schema === "autometa.list/v1" &&
    Array.isArray(document.groups)
  ) {
    return projectFromList(parsed as Parameters<typeof projectFromList>[0]);
  }
  throw new ReportError(
    AM3403,
    `The project file "${shown}" is neither a run manifest (autometa.project/v1, with "nodes") nor the output of autometa list --json --groups --modules --features (autometa.list/v1).`
  );
}

const isPaths = (
  messages: readonly string[] | readonly Envelope[]
): messages is readonly string[] => typeof messages[0] === "string";

/**
 * A name for each path: the fewest trailing segments that no other path ends with, so shards that are all
 * `run.ndjson` are told apart by their folders.
 */
function labelsOf(paths: readonly string[]): string[] {
  const segments = paths.map((path) =>
    resolve(path).replace(/\\/g, "/").split("/")
  );
  return segments.map((own, at) => {
    let depth = 1;
    while (
      depth < own.length &&
      segments.some(
        (other, index) =>
          index !== at &&
          other.slice(-depth).join("/") === own.slice(-depth).join("/")
      )
    ) {
      depth += 1;
    }
    return own.slice(-depth).join("/");
  });
}

/**
 * Refuses a file that is not a stream before it is combined with others: any file of JSON lines parses, and one that
 * holds no run would add nothing without a word. A stream says what wrote it, or that a run started.
 */
function checkStream(path: string, envelopes: readonly Envelope[]): void {
  if (!envelopes.some((each) => each?.meta || each?.testRunStarted)) {
    throw new ReportError(
      AM3401,
      `"${path.replace(
        /\\/g,
        "/"
      )}" is not a Cucumber Messages file: it has neither a meta nor a testRunStarted message.`
    );
  }
}

/** The run of one stream, or of the streams of several shards as one. */
async function readStreams(
  messages: BuildReportOptions["messages"]
): Promise<Run> {
  if (typeof messages === "string") {
    return readRun(await readMessages(messages));
  }
  if (!isPaths(messages)) {
    return readRun(redactEnvelopes(messages));
  }
  const resolved = messages.map((path) => resolve(path));
  const repeated = messages.find(
    (_, at) => resolved.indexOf(resolved[at] as string) !== at
  );
  if (repeated !== undefined) {
    throw new ReportError(
      AM3413,
      `These Messages files cannot be one report: "${repeated.replace(
        /\\/g,
        "/"
      )}" is named twice.`
    );
  }
  const labels = labelsOf(messages);
  const shards: Shard[] = [];
  // One at a time: each stream can be large.
  for (const [at, path] of messages.entries()) {
    const envelopes = await readMessages(path);
    if (messages.length > 1) {
      checkStream(path, envelopes);
    }
    const sources = new Map(
      envelopes.flatMap((each): [string, string][] =>
        each.source ? [[each.source.uri, each.source.data]] : []
      )
    );
    shards.push({
      label: labels[at] as string,
      run: readRun(envelopes),
      sources,
    });
  }
  const [only] = shards;
  if (only !== undefined && shards.length === 1) {
    return only.run;
  }
  try {
    return combineRuns(shards);
  } catch (cause) {
    if (cause instanceof CombineError) {
      throw new ReportError(
        AM3413,
        `These Messages files cannot be one report: ${cause.message}.`,
        cause
      );
    }
    throw cause;
  }
}

/** The run of the Messages streams, with the project's structure when it is given. */
export async function readReport(
  options: Pick<BuildReportOptions, "messages" | "project">
): Promise<Run> {
  const run = await readStreams(options.messages);
  return options.project === undefined
    ? run
    : applyProject(run, await readProject(options.project));
}

/** JSON that is safe inside a `<script>` element: no `</script`, no `<!--`, no line separators. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** The app's HTML with the data in it. */
export function renderReport(template: string, data: ReportData): string {
  if (!template.includes(DATA_MARKER)) {
    throw new ReportError(
      AM3402,
      `The report app has no ${DATA_MARKER} marker to put the run in.`
    );
  }
  const block = `<script type="application/json" id="autometa-data">${jsonForScript(
    data
  )}</script>`;
  // A function, so `$` in the data is not read as a replacement pattern.
  return template.replace(DATA_MARKER, () => block);
}

/**
 * Builds the report: reads the run, and writes one self-contained HTML file with the data inside.
 * It opens from a file, needs no server and loads nothing from the network.
 *
 * ```ts
 * await buildReport({ messages: "reports/run.ndjson", out: "reports/report.html" });
 * ```
 */
export async function buildReport(
  options: BuildReportOptions
): Promise<BuildReportResult> {
  const limit = checkHistoryOptions(options);
  const read = await readReport(options);
  const template = options.template ?? (await readFile(templatePath(), "utf8"));
  const accent =
    options.accent === undefined ? undefined : checkAccent(options.accent);
  const coverage =
    options.coverage === undefined || options.coverage.length === 0
      ? undefined
      : await readCoverageDocs(options.coverage);

  const panels =
    options.panels === undefined || options.panels.length === 0
      ? undefined
      : await readPanels(options.panels);

  /** Writes the report, and the history file when asked, from the history as it was just read. */
  const finish = async (
    existing: readonly HistoryPoint[] | undefined
  ): Promise<BuildReportResult> => {
    const point =
      existing === undefined ? undefined : toHistoryPoint(read, coverage);
    // What the report compares with: the runs before this one, then this one, last. What the file
    // keeps is sorted by start, whatever the order the builds ran in.
    const points =
      existing === undefined || point === undefined
        ? undefined
        : historyBefore(existing, point, limit);
    const run = points === undefined ? read : markFlaky(read, points);
    const html = renderReport(template, {
      v: 1,
      run,
      config: {
        ...options.config,
        ...(accent === undefined ? {} : { accent }),
      },
      ...(coverage === undefined ? {} : { coverage }),
      ...(panels === undefined ? {} : { panels }),
      ...(points === undefined
        ? {}
        : {
            history: forReport(
              points,
              new Set(run.scenarios.map((scenario) => scenario.key))
            ),
          }),
    });
    const out = resolve(options.out);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, html, "utf8");
    const historyWritten =
      options.append === true &&
      options.history !== undefined &&
      existing !== undefined &&
      point !== undefined
        ? await writeHistoryFile(
            options.history,
            mergeHistory(existing, point, limit)
          )
        : undefined;
    return {
      out,
      bytes: Buffer.byteLength(html),
      run,
      warnings:
        historyWritten === undefined ||
        existing === undefined ||
        point === undefined ||
        options.history === undefined
          ? []
          : environmentWarnings(existing, point, options.history),
      ...(points === undefined ? {} : { history: points }),
      ...(historyWritten === undefined ? {} : { historyWritten }),
    };
  };

  const history = options.history;
  if (history === undefined) {
    return finish(undefined);
  }
  // The history is read before anything is written: a history that cannot be read stops the build.
  // An append reads, merges and writes while it holds the lock, so builds that append at once each
  // find what the others wrote.
  return options.append === true
    ? withHistoryLock(resolve(history), async () =>
        finish(await readHistoryFile(history))
      )
    : finish(await readHistoryFile(history));
}
