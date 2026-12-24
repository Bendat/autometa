/**
 * A run's Cucumber Messages stream: what it says each attempt sent, the trace records it holds already, and the rewrite
 * that adds more. The new file replaces the old one in one step, with the records before `testRunFinished`, so it stays a
 * stream any reader of Cucumber Messages takes.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

import { DiagnosticError } from "@autometa/errors";
import {
  HTTP_EXCHANGE_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  TRACE_MEDIA_TYPE,
  TRACE_SUMMARY_MEDIA_TYPE,
  traceAttachment,
  traceSummaryAttachment,
  type TraceOutcome,
  type TraceRecord,
  type TraceSummaryRecord,
} from "@autometa/messages";

/** The code for a stream that cannot be read. */
export const STREAM_UNREADABLE_CODE = "AM4605";

/** One recorded HTTP call of an attempt. */
export interface Call {
  readonly spanIds: readonly string[];
  readonly sampled: boolean;
  readonly startMs: number;
  readonly durationMs: number;
}

/** One trace an attempt's calls carried. */
export interface StreamTrace {
  readonly traceId: string;
  readonly testCaseStartedId: string;
  readonly calls: Call[];
  /** A step or hook of the attempt failed. */
  failed: boolean;
}

export interface RunStream {
  readonly file: string;
  readonly lines: readonly string[];
  readonly testRunStartedId: string | undefined;
  readonly traces: readonly StreamTrace[];
  /** The trace records the stream holds, by trace id: the line each is on. */
  readonly records: ReadonlyMap<string, { readonly status: TraceOutcome; readonly line: number }>;
  readonly summaryLines: readonly number[];
}

type Json = Record<string, unknown>;

const FAILED: ReadonlySet<string> = new Set(["FAILED", "AMBIGUOUS", "UNDEFINED"]);
const TRACE_ID = /^[0-9a-f]{32}$/;

const unreadable = (file: string, reason: string): DiagnosticError =>
  new DiagnosticError(
    STREAM_UNREADABLE_CODE,
    `${file} cannot be read as a run's Cucumber Messages stream: ${reason}. Give the file "autometa run --format messages:<file>" wrote.`,
    { exitCode: 2 }
  );

const bodyOf = (attachment: Json): Json | undefined => {
  const body = attachment["body"];
  if (typeof body !== "string") {
    return undefined;
  }
  try {
    const text = attachment["contentEncoding"] === "BASE64" ? Buffer.from(body, "base64").toString("utf8") : body;
    return JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
};

const callOf = (record: Json): { readonly traceId: string; readonly call: Call } | undefined => {
  const trace = record["trace"] as
    | { traceId?: unknown; spanIds?: unknown; sampled?: unknown; startMs?: unknown }
    | undefined;
  if (typeof trace?.traceId !== "string" || !TRACE_ID.test(trace.traceId) || !Array.isArray(trace.spanIds)) {
    return undefined;
  }
  return {
    traceId: trace.traceId,
    call: {
      spanIds: trace.spanIds.filter((id): id is string => typeof id === "string"),
      sampled: trace.sampled !== false,
      startMs: Number(trace.startMs) || 0,
      durationMs: Number(record["durationMs"]) || 0,
    },
  };
};

export const readRunStream = (file: string): RunStream => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    throw unreadable(file, (error as NodeJS.ErrnoException).code === "ENOENT" ? "there is no such file" : (error as Error).message);
  }
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  let testRunStartedId: string | undefined;
  let started = false;
  const traces = new Map<string, StreamTrace>();
  const failedAttempts = new Set<string>();
  const records = new Map<string, { status: TraceOutcome; line: number }>();
  const summaryLines: number[] = [];

  lines.forEach((line, index) => {
    let envelope: Json;
    try {
      envelope = JSON.parse(line) as Json;
    } catch {
      throw unreadable(file, `line ${index + 1} is not JSON`);
    }
    const begun = envelope["testRunStarted"] as { id?: string } | undefined;
    if (begun) {
      started = true;
      testRunStartedId = begun.id;
    }
    const step = envelope["testStepFinished"] as { testCaseStartedId?: string; testStepResult?: { status?: string } } | undefined;
    if (step?.testCaseStartedId && FAILED.has(step.testStepResult?.status ?? "")) {
      failedAttempts.add(step.testCaseStartedId);
    }
    const attachment = envelope["attachment"] as Json | undefined;
    if (!attachment) {
      return;
    }
    const mediaType = attachment["mediaType"];
    if (mediaType === TRACE_SUMMARY_MEDIA_TYPE) {
      summaryLines.push(index);
      return;
    }
    const read =
      mediaType === TRACE_MEDIA_TYPE || mediaType === HTTP_EXCHANGE_MEDIA_TYPE || mediaType === SCENARIO_OUTCOME_MEDIA_TYPE;
    const record = read ? bodyOf(attachment) : undefined;
    if (!record) {
      return;
    }
    // A failure no step shows, such as one in a fixture's cleanup.
    if (mediaType === SCENARIO_OUTCOME_MEDIA_TYPE) {
      const attempt = attachment["testCaseStartedId"];
      if (typeof attempt === "string" && record["status"] === "failed") {
        failedAttempts.add(attempt);
      }
      return;
    }
    if (mediaType === TRACE_MEDIA_TYPE) {
      records.set(String(record["traceId"]), { status: record["status"] as TraceOutcome, line: index });
      return;
    }
    const attempt = attachment["testCaseStartedId"];
    const sent = typeof attempt === "string" ? callOf(record) : undefined;
    if (sent && typeof attempt === "string") {
      const known = traces.get(sent.traceId) ?? { traceId: sent.traceId, testCaseStartedId: attempt, calls: [], failed: false };
      known.calls.push(sent.call);
      traces.set(sent.traceId, known);
    }
  });
  if (!started) {
    throw unreadable(file, "it has no testRunStarted message");
  }
  for (const trace of traces.values()) {
    trace.failed = failedAttempts.has(trace.testCaseStartedId);
  }
  return { file, lines, testRunStartedId, traces: [...traces.values()], records, summaryLines };
};

const envelopeOf = (owner: Json, record: { readonly mediaType: string; readonly body: string }): string =>
  JSON.stringify({ attachment: { ...owner, body: record.body, contentEncoding: "IDENTITY", mediaType: record.mediaType } });

/** Writes `stream` with `added` in it, in place of any record it held for the same trace, and one new summary. */
export const writeRunStream = (
  stream: RunStream,
  added: readonly { readonly testCaseStartedId: string; readonly record: TraceRecord }[],
  summary: TraceSummaryRecord
): void => {
  const replaced = new Set(stream.summaryLines);
  for (const { record } of added) {
    const known = stream.records.get(record.traceId);
    if (known) {
      replaced.add(known.line);
    }
  }
  const lines = stream.lines.filter((_, index) => !replaced.has(index));
  const inserted = [
    ...added.map(({ testCaseStartedId, record }) => envelopeOf({ testCaseStartedId }, traceAttachment(record))),
    envelopeOf(
      stream.testRunStartedId === undefined ? {} : { testRunStartedId: stream.testRunStartedId },
      traceSummaryAttachment(summary)
    ),
  ];
  const finished = lines.findIndex((line) => line.startsWith(`{"testRunFinished"`));
  lines.splice(finished < 0 ? lines.length : finished, 0, ...inserted);
  const temporary = `${stream.file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${lines.join("\n")}\n`, "utf8");
    renameSync(temporary, stream.file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};
