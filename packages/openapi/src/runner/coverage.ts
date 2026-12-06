import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { AM4411, AM4418, AM4419, SpecError, formatDiagnostic, type SpecDiagnostic } from "../errors";
import {
  computeCoverage,
  renderCoverageMarkdown,
  type CoverageExchange,
  type CoverageGateConfig,
  type CoverageObservation,
  type CoverageReport,
  type GateFailOn,
  type GateMeasure,
} from "../spec-coverage";
import { loadSpec } from "../load";

import type { RunnerSpecConfig } from "./index";

/** The media type of an exchange record in a Cucumber Messages stream (`@autometa/http` owns the record). */
export const HTTP_EXCHANGE_MEDIA_TYPE = "application/vnd.autometa.http-exchange+json";

/** The exit code of a failed report gate (D-33). */
export const GATE_EXIT_CODE = 8;

export interface CoverageRunOptions {
  /** The project root (the config's folder): spec sources are relative to it. */
  readonly root: string;
  /** The `openapi.specs` config section. */
  readonly specs: Readonly<Record<string, RunnerSpecConfig>>;
  /** Only these specs, by name. Default: every configured spec. */
  readonly only?: readonly string[] | undefined;
  /** Run streams (`run.ndjson`), absolute or relative to `cwd`. Their exchanges are merged. */
  readonly messages: readonly string[];
  /** The folder `messages` and `out` are relative to. Default: the current folder. */
  readonly cwd?: string | undefined;
  /** Where to write `<spec>.coverage.json` and `<spec>.coverage.md`, relative to `cwd`. Default `reports`. */
  readonly out?: string | undefined;
  /** `operations=80` style thresholds: percent each measure must reach. */
  readonly thresholds?: readonly string[] | undefined;
  /** Findings that fail the gate. */
  readonly failOn?: readonly string[] | undefined;
}

export interface CoverageSpecResult {
  readonly name: string;
  readonly report: CoverageReport;
  /** The files written, relative to `cwd`, with `/` separators. */
  readonly jsonPath: string;
  readonly markdownPath: string;
}

export interface CoverageRunResult {
  /** 0, or 8 when a report gate failed. Anything that stops the run throws a `SpecError` (exit 2) instead. */
  readonly exitCode: 0 | 8;
  readonly results: readonly CoverageSpecResult[];
  /** Warnings from loading the specs. */
  readonly warnings: readonly SpecDiagnostic[];
  /** What the command prints on stdout. */
  readonly lines: readonly string[];
}

const posix = (path: string): string => path.split(sep).join("/");

const fail = (code: typeof AM4411 | typeof AM4418 | typeof AM4419, message: string): never => {
  throw new SpecError([{ code, severity: "error", message }]);
};

const GATE_MEASURES: readonly GateMeasure[] = ["operations", "statuses"];
const FAIL_ON: readonly GateFailOn[] = ["undocumented-operation", "undeclared-status", "ambiguous-match"];

/** `["operations=80", "statuses=50"]` as a gate; anything else is AM4419. */
export const parseGate = (thresholds: readonly string[] = [], failOn: readonly string[] = []): CoverageGateConfig | undefined => {
  const parsed: Partial<Record<GateMeasure, number>> = {};
  for (const entry of thresholds) {
    const at = entry.indexOf("=");
    const name = at < 0 ? entry : entry.slice(0, at);
    const text = at < 0 ? "" : entry.slice(at + 1);
    const value = text.trim() === "" ? Number.NaN : Number(text);
    if (!GATE_MEASURES.includes(name as GateMeasure) || !(value >= 0 && value <= 100)) {
      fail(
        AM4419,
        `"${entry}" is not a threshold. Use <measure>=<percent>, with a measure of ${GATE_MEASURES.join(" or ")} and a percent from 0 to 100, for example operations=80.`
      );
    }
    parsed[name as GateMeasure] = value;
  }
  for (const name of failOn) {
    if (!FAIL_ON.includes(name as GateFailOn)) {
      fail(AM4419, `"${name}" is not something --fail-on can name. Use ${FAIL_ON.join(", ")}.`);
    }
  }
  if (Object.keys(parsed).length === 0 && failOn.length === 0) return undefined;
  return { thresholds: parsed, failOn: failOn as GateFailOn[] };
};

/** The members an envelope of a Cucumber Messages stream can have. Any other object is not one. */
const ENVELOPE_KEYS = [
  "attachment",
  "externalAttachment",
  "gherkinDocument",
  "hook",
  "meta",
  "parameterType",
  "parseError",
  "pickle",
  "source",
  "stepDefinition",
  "suggestion",
  "testCase",
  "testCaseFinished",
  "testCaseStarted",
  "testRunFinished",
  "testRunStarted",
  "testRunHookFinished",
  "testRunHookStarted",
  "testStepFinished",
  "testStepStarted",
  "undefinedParameterType",
] as const;

interface PickleInfo {
  readonly name: string;
  readonly uri?: string | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * The exchange records in one Cucumber Messages stream (NDJSON), each with the scenario it was
 * made in. The scenario comes from following the attachment's `testCaseStartedId` to its test case
 * and pickle. A line that is not JSON, or JSON that is not an envelope, makes the file unreadable
 * (AM4418): half of a stream would give a coverage that looks complete.
 */
export const readExchanges = async (file: string, label: string = file): Promise<CoverageObservation[]> => {
  const pickles = new Map<string, PickleInfo>();
  const testCases = new Map<string, string>();
  const started = new Map<string, string>();
  const attachments: { exchange: CoverageExchange; testCaseStartedId: string | undefined }[] = [];
  let envelopes = 0;
  let lineNumber = 0;

  // One line at a time, so a stream of hundreds of megabytes is never held whole.
  let problem: string | undefined;
  const onLine = (line: string): void => {
    lineNumber += 1;
    if (problem !== undefined || line.trim() === "") return;
    let envelope: unknown;
    try {
      envelope = JSON.parse(line);
    } catch {
      problem = `${label}:${lineNumber} is not JSON. A run stream (--format messages:<file>) has one Cucumber Messages envelope per line.`;
      return;
    }
    const members = isRecord(envelope) ? envelope : {};
    if (!isRecord(envelope) || !ENVELOPE_KEYS.some((key) => key in members)) {
      problem = `${label}:${lineNumber} is not a Cucumber Messages envelope.`;
      return;
    }
    envelopes += 1;
    const { pickle, testCase, testCaseStarted, attachment } = envelope;
    if (isRecord(pickle) && text(pickle.id) !== undefined) {
      pickles.set(pickle.id as string, { name: text(pickle.name) ?? "", ...(text(pickle.uri) !== undefined ? { uri: text(pickle.uri) as string } : {}) });
    } else if (isRecord(testCase) && text(testCase.id) !== undefined && text(testCase.pickleId) !== undefined) {
      testCases.set(testCase.id as string, testCase.pickleId as string);
    } else if (isRecord(testCaseStarted) && text(testCaseStarted.id) !== undefined && text(testCaseStarted.testCaseId) !== undefined) {
      started.set(testCaseStarted.id as string, testCaseStarted.testCaseId as string);
    } else if (isRecord(attachment) && attachment.mediaType === HTTP_EXCHANGE_MEDIA_TYPE && text(attachment.body) !== undefined) {
      const body = attachment.contentEncoding === "BASE64" ? Buffer.from(attachment.body as string, "base64").toString("utf8") : (attachment.body as string);
      let exchange: unknown;
      try {
        exchange = JSON.parse(body);
      } catch {
        problem = `${label}:${lineNumber} holds an HTTP exchange record that is not JSON.`;
        return;
      }
      if (isRecord(exchange) && typeof exchange.method === "string") {
        attachments.push({ exchange: exchange as unknown as CoverageExchange, testCaseStartedId: text(attachment.testCaseStartedId) });
      }
    }
  };
  const stream = createReadStream(file, { encoding: "utf8" });
  const unreadable = await new Promise<string | undefined>((done) => {
    let pending = "";
    stream.on("data", (chunk: string | Buffer) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) onLine(line.endsWith("\r") ? line.slice(0, -1) : line);
    });
    stream.once("end", () => {
      if (pending !== "") onLine(pending.endsWith("\r") ? pending.slice(0, -1) : pending);
      done(undefined);
    });
    stream.once("error", (error: NodeJS.ErrnoException) => {
      done(
        error.code === "ENOENT" || error.code === "EISDIR"
          ? `Cannot read ${label} (${error.code}). Write a run stream with: autometa run --format messages:${label}`
          : `Cannot read ${label}: ${error.message}`
      );
    });
  });
  if (unreadable !== undefined) return fail(AM4418, unreadable);
  if (problem !== undefined) return fail(AM4418, problem);
  if (envelopes === 0) {
    return fail(AM4418, `${label} is empty: it holds no Cucumber Messages. Write a run stream with: autometa run --format messages:${label}`);
  }

  return attachments.map(({ exchange, testCaseStartedId }) => {
    const testCaseId = testCaseStartedId === undefined ? undefined : started.get(testCaseStartedId);
    const pickleId = testCaseId === undefined ? undefined : testCases.get(testCaseId);
    const pickle = pickleId === undefined ? undefined : pickles.get(pickleId);
    return { exchange, ...(pickle ? { scenario: pickle } : {}) };
  });
};

const selectSpecs = (options: CoverageRunOptions): string[] => {
  const known = Object.keys(options.specs);
  if (known.length === 0) {
    return fail(
      AM4411,
      'No OpenAPI specs are configured. Add `openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } }` to the default config.'
    );
  }
  const wanted = options.only ?? [];
  const unknown = wanted.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    fail(AM4411, `No OpenAPI spec named ${unknown.map((name) => `"${name}"`).join(", ")} in the config. Configured: ${known.join(", ")}.`);
  }
  return wanted.length > 0 ? known.filter((name) => wanted.includes(name)) : known;
};

const percentText = (value: number | null): string => (value === null ? "-" : `${value}%`);

/**
 * `autometa coverage openapi`: reads the run streams, measures each configured spec against the
 * exchanges recorded with its hash, and writes `<spec>.coverage.json` and `<spec>.coverage.md`.
 * Several streams (workers' shards, or runs) are merged. A failed gate is exit code 8; a spec that
 * cannot be loaded, a stream that cannot be read or an option that cannot be used throws a
 * `SpecError` (exit 2).
 */
export const runCoverageOpenapi = async (options: CoverageRunOptions): Promise<CoverageRunResult> => {
  const root = resolve(options.root);
  const cwd = resolve(options.cwd ?? process.cwd());
  const names = selectSpecs(options);
  const gate = parseGate(options.thresholds, options.failOn);
  if (options.messages.length === 0) {
    fail(AM4418, "No run stream given. Pass --messages <run.ndjson>, written by: autometa run --format messages:<run.ndjson>");
  }

  const observations: CoverageObservation[] = [];
  for (const file of options.messages) {
    // One at a time: spreading a large stream into `push` would pass every exchange as an argument.
    for (const observation of await readExchanges(resolve(cwd, file), posix(file))) observations.push(observation);
  }

  const outDir = resolve(cwd, options.out ?? "reports");
  const warnings: SpecDiagnostic[] = [];
  const results: CoverageSpecResult[] = [];
  const lines: string[] = [];
  for (const name of names) {
    const config = options.specs[name] as RunnerSpecConfig;
    const spec = await loadSpec(config.source, { name, cwd: root, ...(config.validate ? { validate: config.validate } : {}) });
    warnings.push(...spec.diagnostics);
    const report = computeCoverage(spec, observations, { sources: options.messages.length, ...(gate ? { gate } : {}) });
    const jsonFile = join(outDir, `${name}.coverage.json`);
    const markdownFile = join(outDir, `${name}.coverage.md`);
    mkdirSync(dirname(jsonFile), { recursive: true });
    writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(markdownFile, renderCoverageMarkdown(report));
    const jsonPath = posix(relative(cwd, jsonFile));
    const markdownPath = posix(relative(cwd, markdownFile));
    results.push({ name, report, jsonPath, markdownPath });

    const { operations, statuses } = report.measures;
    lines.push(
      `${name}: operations ${operations.covered}/${operations.total} (${percentText(operations.percent)}), statuses ${statuses.covered}/${statuses.total} (${percentText(statuses.percent)}), ${report.findings.length} finding${report.findings.length === 1 ? "" : "s"}`,
      `  ${jsonPath}`,
      `  ${markdownPath}`
    );
    if (report.gate && !report.gate.passed) lines.push(`  gate failed: ${report.gate.failures.join("; ")}`);
  }
  const failed = results.some((entry) => entry.report.gate && !entry.report.gate.passed);
  return { exitCode: failed ? GATE_EXIT_CODE : 0, results, warnings, lines };
};

/** The warnings of a coverage run as the lines the command prints on stderr. */
export const formatCoverageDiagnostics = (result: CoverageRunResult, root: string): string[] =>
  result.warnings.map((entry) => formatDiagnostic(entry, { cwd: resolve(root) }));
