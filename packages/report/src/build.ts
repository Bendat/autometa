import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { REPORT_ACCENTS, type ReportAccent } from "@autometa/config";
import { parseNdjson } from "@autometa/messages";
import type { Envelope } from "@cucumber/messages";

import {
  AM3401,
  AM3402,
  AM3403,
  AM3404,
  AM3405,
  AM3406,
  ReportError,
} from "./errors.js";
import {
  CoverageReadError,
  readCoverage,
  type CoverageDoc,
} from "./model/coverage.js";
import { readRun } from "./model/ingest.js";
import {
  applyProject,
  projectFromList,
  type ProjectInput,
} from "./model/project.js";
import { redactLine } from "./model/redact.js";
import { isTextMediaType } from "./model/text-type.js";
import type { ReportConfig, ReportData, Run } from "./model/types.js";

export interface BuildReportOptions {
  /**
   * The run: the path of an NDJSON file `autometa run --standalone --format messages` wrote, or its
   * envelopes (a path is relative to the working folder).
   */
  readonly messages: string | readonly Envelope[];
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

/** A file-system error's message with its path in forward slashes, as every path Autometa prints is. */
function causeText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).replace(/\\/g, "/");
}

/** Reads a Messages file. Every line is redacted before it is parsed, and base64 text bodies after. */
export async function readMessages(path: string): Promise<Envelope[]> {
  let text: string;
  try {
    text = await readFile(resolve(path), "utf8");
  } catch (cause) {
    throw new ReportError(
      AM3401,
      `Cannot read the run at "${path.replace(/\\/g, "/")}": ${causeText(cause)}`,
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
        parsed = JSON.parse(redactLine(content));
      } catch (cause) {
        throw new ReportError(
          AM3404,
          `The coverage file ${shown} is not JSON: ${(cause as Error).message}`,
          cause
        );
      }
    } else {
      parsed = JSON.parse(redactLine(JSON.stringify(input)));
    }
    try {
      docs.push(readCoverage(parsed, file));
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
  return docs;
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

/** The run of a Messages stream, with the project's structure when it is given. */
export async function readReport(
  options: Pick<BuildReportOptions, "messages" | "project">
): Promise<Run> {
  const envelopes =
    typeof options.messages === "string"
      ? await readMessages(options.messages)
      : redactEnvelopes(options.messages);
  const run = readRun(envelopes);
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
  const run = await readReport(options);
  const template = options.template ?? (await readFile(templatePath(), "utf8"));
  const accent =
    options.accent === undefined ? undefined : checkAccent(options.accent);
  const coverage =
    options.coverage === undefined || options.coverage.length === 0
      ? undefined
      : await readCoverageDocs(options.coverage);
  const html = renderReport(template, {
    v: 1,
    run,
    config: {
      ...options.config,
      ...(accent === undefined ? {} : { accent }),
    },
    ...(coverage === undefined ? {} : { coverage }),
  });
  const out = resolve(options.out);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, html, "utf8");
  return { out, bytes: Buffer.byteLength(html), run };
}
