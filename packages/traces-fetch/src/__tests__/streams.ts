/** Small run streams for the tests: attempts, the calls they recorded, and whether a step failed. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HTTP_EXCHANGE_MEDIA_TYPE, TRACE_MEDIA_TYPE, TRACE_SUMMARY_MEDIA_TYPE, type TraceRecord, type TraceSummaryRecord } from "@autometa/messages";

export interface Sent {
  readonly traceId: string;
  readonly spanId: string;
  readonly sampled: boolean;
  readonly startMs: number;
  readonly durationMs: number;
}

export interface Attempt {
  readonly id: string;
  readonly failed?: boolean;
  readonly calls: readonly Sent[];
  /** More envelopes of the attempt. */
  readonly more?: readonly object[];
}

export const newTraceId = (): string => randomBytes(16).toString("hex");

export const newCall = (traceId: string, extra: Partial<Sent> = {}): Sent => ({
  traceId,
  spanId: randomBytes(8).toString("hex"),
  sampled: true,
  startMs: Date.now(),
  durationMs: 20,
  ...extra,
});

/** Calls the service as the HTTP client would, so the stub records a server span under the call. */
export const send = async (url: string, path: string, call: Sent): Promise<void> => {
  const response = await fetch(`${url}${path}`, {
    headers: { traceparent: `00-${call.traceId}-${call.spanId}-${call.sampled ? "01" : "00"}` },
  });
  await response.text();
};

const attachment = (owner: object, mediaType: string, body: unknown): object => ({
  attachment: { ...owner, body: JSON.stringify(body), contentEncoding: "IDENTITY", mediaType },
});

export const writeStream = (attempts: readonly Attempt[]): string => {
  const envelopes: object[] = [{ testRunStarted: { id: "run-1" } }];
  for (const attempt of attempts) {
    for (const call of attempt.calls) {
      envelopes.push(
        attachment({ testCaseStartedId: attempt.id }, HTTP_EXCHANGE_MEDIA_TYPE, {
          version: 1,
          method: "GET",
          durationMs: call.durationMs,
          trace: { traceId: call.traceId, spanIds: [call.spanId], sampled: call.sampled, startMs: call.startMs },
        })
      );
    }
    envelopes.push(...(attempt.more ?? []));
    envelopes.push({
      testStepFinished: { testCaseStartedId: attempt.id, testStepResult: { status: attempt.failed ? "FAILED" : "PASSED" } },
    });
  }
  envelopes.push({ testRunFinished: { success: true } });
  const file = join(mkdtempSync(join(tmpdir(), "traces-fetch-")), "run.ndjson");
  writeFileSync(file, `${envelopes.map((envelope) => JSON.stringify(envelope)).join("\n")}\n`);
  return file;
};

interface Read {
  readonly kinds: string[];
  readonly traces: Map<string, TraceRecord & { readonly testCaseStartedId: string }>;
  readonly summaries: TraceSummaryRecord[];
}

export const readBack = (file: string): Read => {
  const envelopes = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, { mediaType?: string; body?: string; testCaseStartedId?: string }>);
  const traces: Read["traces"] = new Map();
  const summaries: TraceSummaryRecord[] = [];
  for (const { attachment: attached } of envelopes) {
    if (attached?.mediaType === TRACE_MEDIA_TYPE) {
      const record = JSON.parse(attached.body ?? "") as TraceRecord;
      traces.set(record.traceId, { ...record, testCaseStartedId: attached.testCaseStartedId ?? "" });
    }
    if (attached?.mediaType === TRACE_SUMMARY_MEDIA_TYPE) {
      summaries.push(JSON.parse(attached.body ?? "") as TraceSummaryRecord);
    }
  }
  return { kinds: envelopes.map((envelope) => Object.keys(envelope)[0] ?? ""), traces, summaries };
};
