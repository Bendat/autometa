import type { Envelope } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import { fixtureEnvelopes } from "../__tests__/helpers.js";
import { readRun } from "./ingest.js";
import type { Run } from "./types.js";

/**
 * A run with workers writes its stream in arrival order (D-149): each worker's scenarios come as whole batches, the batches
 * of different workers interleave, and every test case says which worker ran it. The report reads the stream the same
 * either way, so the stream of the cafe example (written by one process) is dealt out to three workers here, with the
 * scenario batches in another order, and read again.
 */

const kindOf = (envelope: Envelope): string => Object.keys(envelope)[0] ?? "";

/** The messages of each test case, `testCase` to `testCaseFinished`, and where they sit in the stream. */
function scenarioBatches(envelopes: readonly Envelope[]): { readonly at: number; readonly length: number }[] {
  const batches: { at: number; length: number }[] = [];
  let open: { at: number; length: number } | undefined;
  envelopes.forEach((envelope, at) => {
    if (open === undefined && (envelope.testCase || envelope.testCaseStarted)) {
      open = { at, length: 0 };
    }
    if (open) {
      open.length += 1;
      if (envelope.testCaseFinished) {
        batches.push(open);
        open = undefined;
      }
    }
  });
  return batches;
}

/** The stream with its scenario batches dealt out to `workers` workers and put in another order: the first last, and so on. */
function dealtOut(envelopes: readonly Envelope[], workers: number): Envelope[] {
  const batches = scenarioBatches(envelopes);
  const contents = batches.map(({ at, length }, index) =>
    envelopes.slice(at, at + length).map((envelope): Envelope => {
      const worker = String((index % workers) + 1);
      return envelope.testCaseStarted ? { testCaseStarted: { ...envelope.testCaseStarted, workerId: worker } } : envelope;
    })
  );
  contents.reverse();
  // The slots stay where they are; the batches that fill them are dealt in the other order.
  const out: Envelope[] = [];
  let cursor = 0;
  batches.forEach(({ at, length }, index) => {
    out.push(...envelopes.slice(cursor, at), ...(contents[index] as Envelope[]));
    cursor = at + length;
  });
  out.push(...envelopes.slice(cursor));
  return out;
}

/**
 * What a reader shows of the scenarios, in a fixed order, with each attachment id read as the attachment: the reader numbers
 * attachments as they arrive, so the same attachment has another number when the batches arrive in another order.
 */
const shown = (run: Run): unknown[] => {
  const bodyOf = (id: string): unknown => {
    const { body, mediaType, fileName } = run.attachments[id] ?? {};
    return { body, mediaType, fileName };
  };
  const resolve = (value: unknown, key?: string): unknown =>
    key === "attachments" && Array.isArray(value)
      ? value.map((id) => bodyOf(String(id)))
      : Array.isArray(value)
        ? value.map((entry) => resolve(entry))
        : value !== null && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, resolve(entry, name)]))
          : value;
  return [...run.scenarios]
    .sort((a, b) => `${a.uri}|${a.line ?? 0}|${a.name}`.localeCompare(`${b.uri}|${b.line ?? 0}|${b.name}`))
    .map((scenario) => resolve(scenario));
};

describe("the report reading a stream written with workers", () => {
  const serial = fixtureEnvelopes("cafe-run.ndjson");
  const written = dealtOut(serial, 3);

  it("has the same scenarios in another order, each with its own worker", () => {
    expect(written.map(kindOf)).not.toEqual(serial.map(kindOf));
    const workers = new Set(written.flatMap((envelope) => (envelope.testCaseStarted ? [envelope.testCaseStarted.workerId] : [])));
    expect(workers).toEqual(new Set(["1", "2", "3"]));
  });

  it("reads the same run: scenarios, steps, totals, attachments and problems", () => {
    const before = readRun(serial);
    const after = readRun(written);
    expect(after.problems).toEqual([]);
    expect(after.totals).toEqual(before.totals);
    expect(after.stepTotals).toEqual(before.stepTotals);
    expect(after.scenarios).toHaveLength(before.scenarios.length);
    expect(shown(after)).toEqual(shown(before));
    expect(Object.values(after.attachments).map((entry) => entry.body).sort()).toEqual(
      Object.values(before.attachments).map((entry) => entry.body).sort()
    );
    expect(after.stepDefs).toEqual(before.stepDefs);
    expect(after.features).toEqual(before.features);
    expect(after.finished).toBe(true);
    expect(after.success).toBe(before.success);
  });
});
