// The server spans `autometa traces fetch` keeps, shown under the requests that started them.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import type { TraceRecord, TraceRecordSpan } from "@autometa/messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";
import { assignSpans, rowsOf } from "./app/spans.js";
import { combineRuns } from "./model/combine.js";
import { readRun } from "./model/ingest.js";

const RUN = "all-features";
const NAME = "Order a drink that is out of stock";
const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);
const PASSED = SCENARIO.steps.findIndex((step) => !step.isBackground && step.status === "passed") + 1;
const FAILED = SCENARIO.steps.findIndex((step) => step.status === "failed") + 1;
const TRACE = "0af7651916cd43dd8448eb211c80319c";
const id = (n: number): string => n.toString(16).padStart(16, "0");
const FIRST = id(101);
const SECOND = id(102);

const span = (n: number, parent: string | undefined, extra: Partial<TraceRecordSpan> = {}): TraceRecordSpan => ({
  spanId: id(n),
  ...(parent === undefined ? {} : { parentSpanId: parent }),
  name: `span ${n}`,
  service: "orders-service",
  startMs: 1000 + n,
  durationMs: 4,
  status: "unset",
  attributes: {},
  ...extra,
});

const record = (spans: TraceRecordSpan[], extra: Partial<TraceRecord> = {}): TraceRecord => ({
  version: 1,
  traceId: TRACE,
  source: "otlp",
  fetchedAt: "2026-01-01T00:00:00.000Z",
  status: "found",
  spans,
  ...extra,
});

/**
 * The fixture with a request attached to a step for each of `calls`, and the trace's record and summary at the end of the
 * run, as a fetch writes them.
 */
function traced(position: number, calls: readonly string[], fetched?: TraceRecord, summary?: object): Envelope[] {
  const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
  const pickle = envelopes.find((e) => e.pickle?.name === NAME)?.pickle;
  const testCase = envelopes.find((e) => e.testCase?.pickleId === pickle?.id)?.testCase;
  const started = envelopes.find((e) => e.testCaseStarted?.testCaseId === testCase?.id)?.testCaseStarted;
  const testStepId = testCase?.testSteps[position]?.id;
  const attachment = (owner: object, mediaType: string, body: unknown): Envelope =>
    ({ attachment: { ...owner, mediaType, contentEncoding: "IDENTITY", body: JSON.stringify(body) } }) as unknown as Envelope;
  return envelopes.flatMap((envelope) => {
    if (envelope.testStepStarted?.testCaseStartedId === started?.id && envelope.testStepStarted?.testStepId === testStepId) {
      return [
        envelope,
        ...calls.map((spanId) =>
          attachment({ testCaseStartedId: started?.id, testStepId }, "application/vnd.autometa.http-exchange+json", {
            version: 1,
            method: "GET",
            template: "/orders",
            status: 200,
            durationMs: 12,
            attempts: 1,
            trace: { traceId: TRACE, spanIds: [spanId], sampled: true, startMs: 1000 },
          })
        ),
      ];
    }
    if (envelope.testRunFinished) {
      return [
        ...(fetched ? [attachment({ testCaseStartedId: started?.id }, "application/vnd.autometa.trace+json", fetched)] : []),
        ...(summary ? [attachment({}, "application/vnd.autometa.trace-summary+json", summary)] : []),
        envelope,
      ];
    }
    return [envelope];
  });
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-spans-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const open = (envelopes: Envelope[], scheduler = manualScheduler()): Promise<ReportDocument> =>
  openReport(dir, RUN, `#/s/${SCENARIO.key}`, envelopes, {}, scheduler);

/** The requests these tests attach: the fixture has one of its own, of another length. */
const exchanges = (document: ReportDocument): Element[] =>
  [...document.querySelectorAll("details.att")].filter((each) => each.querySelector(".dur")?.textContent === "12 ms");
const summaryOf = (row: Element | undefined): string | undefined => row?.querySelector(".srvsum")?.textContent ?? undefined;
const namesIn = (row: Element | undefined): (string | null)[] =>
  [...(row?.querySelectorAll(".srvname code") ?? [])].map((each) => each.textContent);

describe("server spans in the report", () => {
  it("lists a request's spans under it, as a tree, and counts them on its line", async () => {
    const spans = [
      span(2, id(1), { attributes: { "db.system.name": "postgresql" } }),
      span(1, FIRST),
      span(3, SECOND),
    ];
    const document = await open(traced(PASSED, [FIRST, SECOND], record(spans)));
    const [first, second] = exchanges(document);

    expect(summaryOf(first)).toBe("server 5 ms · 2 spans");
    expect(summaryOf(second)).toBe("server 4 ms · 1 span");
    expect(namesIn(first)).toEqual(["span 1", "span 2"]);
    expect(namesIn(second)).toEqual(["span 3"]);
    expect(first?.querySelector(".srvmore th")?.textContent).toBe("db.system.name");
    expect(first?.hasAttribute("open")).toBe(false);
    // The record is not an attachment of its own.
    expect(document.body.textContent).not.toContain("vnd.autometa.trace");
  });

  it("opens the request of a failed step when its trace has an error", async () => {
    const spans = [span(1, FIRST, { status: "error", statusMessage: "no stock row" })];
    const document = await open(traced(FAILED, [FIRST], record(spans)));
    const [exchange] = exchanges(document);

    expect(summaryOf(exchange)).toBe("server 4 ms · 1 span · 1 error");
    expect(exchange?.hasAttribute("open")).toBe(true);
    expect(exchange?.querySelector(".srvmore .srverr")?.textContent).toBe("no stock row");

    const passed = await open(traced(PASSED, [FIRST], record(spans)));
    expect(exchanges(passed)[0]?.hasAttribute("open")).toBe(false);
  });

  it("draws each span in order, indented by depth, with a bar from where it started", async () => {
    const spans = [
      span(1, FIRST, { startMs: 1000, durationMs: 10 }),
      span(3, id(1), { startMs: 1005, durationMs: 5 }),
      span(2, id(1), { startMs: 1002, durationMs: 2 }),
    ];
    const [exchange] = exchanges(await open(traced(PASSED, [FIRST], record(spans))));

    expect(namesIn(exchange)).toEqual(["span 1", "span 2", "span 3"]);
    const styles = (selector: string): string[] =>
      [...(exchange?.querySelectorAll(selector) ?? [])].map((each) => (each.getAttribute("style") ?? "").replace(/\s/g, ""));
    expect(styles(".srvname").map((style) => /padding-left:(\d+)/.exec(style)?.[1])).toEqual(["0", "14", "14"]);
    expect(styles(".srvbar > span").map((style) => /margin-left:(\d+)%/.exec(style)?.[1])).toEqual(["0", "20", "50"]);
    expect(styles(".srvbar > span").map((style) => /(?:^|;)width:(\d+)%/.exec(style)?.[1])).toEqual(["100", "20", "50"]);
  });

  it("says what is missing from the spans it has", async () => {
    const fetched = record([span(1, FIRST)], { status: "partial", omitted: { spans: 7, logs: 0 } });
    const [exchange] = exchanges(await open(traced(PASSED, [FIRST], fetched)));

    expect(exchange?.querySelector(".srvnote")?.textContent).toBe(
      "Spans were still arriving when the fetch ended. 7 more spans of this trace were cut."
    );
  });

  it("puts a span's log lines under it, and the rest once under the first request with spans", async () => {
    const logs = [
      { timeMs: 1, severity: "ERROR", message: "of the second span", spanId: id(3) },
      { timeMs: 2, severity: "WARN", message: "of no span" },
    ];
    const fetched = record([span(1, FIRST), span(3, SECOND)], { logs });
    const [first, second] = exchanges(await open(traced(PASSED, [FIRST, SECOND], fetched)));

    const lines = (row: Element | undefined, selector: string): (string | null)[] =>
      [...(row?.querySelectorAll(selector) ?? [])].map((each) => each.textContent);
    expect(lines(first, ".srv > .srvlogs li")).toEqual(["WARN of no span"]);
    expect(lines(second, ".srv > .srvlogs li")).toEqual([]);
    expect(lines(second, ".srvmore .srvlogs li")).toEqual(["ERROR of the second span"]);
  });

  it("opens the request of a failed step when its transcript follows it", async () => {
    const envelopes = traced(FAILED, [FIRST], record([span(1, FIRST, { status: "error" })]));
    const at = envelopes.findIndex((each) => each.attachment?.body.includes('"durationMs":12'));
    const exchange = envelopes[at]?.attachment as NonNullable<Envelope["attachment"]>;
    envelopes.splice(at + 1, 0, {
      attachment: { ...exchange, mediaType: "text/plain", fileName: "GET /orders.txt", body: "GET /orders HTTP/1.1" },
    });
    const [shown] = exchanges(await open(envelopes));

    expect(shown?.textContent).toContain("GET /orders HTTP/1.1");
    expect(shown?.hasAttribute("open")).toBe(true);
  });

  it("keeps a span no request can be given among the scenario's other spans", async () => {
    const scheduler = manualScheduler();
    const document = await open(traced(PASSED, [FIRST, SECOND], record([span(1, FIRST), span(9, id(77))])), scheduler);

    expect(namesIn(exchanges(document)[0])).toEqual(["span 1"]);
    expect(exchanges(document)[1]?.querySelector(".srvnote")?.textContent).toBe("No server spans for this request.");
    const button = [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) =>
      each.textContent?.includes("Other server spans")
    );
    button?.click();
    await scheduler.flush();
    expect(namesIn(button?.parentElement ?? undefined)).toEqual(["span 9"]);
  });

  it.each([
    ["not-found", "No server spans: the backend did not have the trace when the wait ended."],
    ["not-sampled", "No server spans: the trace was not sampled."],
    ["error", "No server spans: the fetch failed (the backend answered 500)."],
  ] as const)("says why a %s trace has none", async (status, line) => {
    const fetched = record([], { status, ...(status === "error" ? { note: "the backend answered 500" } : {}) });
    const [exchange] = exchanges(await open(traced(PASSED, [FIRST], fetched)));

    expect(summaryOf(exchange)).toBeUndefined();
    expect(exchange?.querySelector(".srvnote")?.textContent).toBe(line);
  });

  it("says which requests the cap left out", async () => {
    const summary = { version: 1, capped: 1, cappedTraceIds: [TRACE] };
    const document = await open(traced(PASSED, [FIRST], undefined, summary));
    const [exchange] = exchanges(document);

    expect(exchange?.querySelector(".srvnote")?.textContent).toBe("No server spans: not fetched, over the cap on traces.");
    expect(document.body.textContent).not.toContain("trace-summary");
  });

  it("looks as it did for a run nothing was fetched for", async () => {
    const document = await open(traced(PASSED, [FIRST]));

    expect(document.querySelector(".srv, .srvsum, .srvnote")).toBeNull();
  });

  it("keeps the spans, and the traces left out, of every stream of a combined run", () => {
    const first = readRun(traced(PASSED, [FIRST], record([span(1, FIRST)])));
    const summary = { version: 1, capped: 1, cappedTraceIds: ["e".repeat(32)] };
    const second = readRun(traced(PASSED, [SECOND], record([span(3, SECOND)], { traceId: "f".repeat(32) }), summary));
    const combined = combineRuns([
      { label: "one", run: first },
      { label: "two", run: { ...second, scenarios: [] } },
    ]);

    expect(Object.keys(combined.traces ?? {}).sort()).toEqual([TRACE, "f".repeat(32)].sort());
    expect(combined.tracesCapped).toEqual(["e".repeat(32)]);
  });
});

describe("placing spans", () => {
  it("gives a broken chain to a trace's only request", () => {
    const orphan = span(9, id(77));
    expect(assignSpans([orphan], [{ id: "a", spanIds: [FIRST] }]).byCall.get("a")).toEqual([orphan]);
  });

  it("shows spans that name each other as parents, once each", () => {
    expect(rowsOf([span(1, id(2)), span(2, id(1))]).rows.map((row) => row.span.name)).toEqual(["span 1", "span 2"]);
  });
});
