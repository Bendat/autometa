// A scenario's Timeline in the built report app: a report is built from a recorded run, opened in a DOM, and read like a
// reader would.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";

const RUN = "cafe-run";
const NAME = "A second service as a named fixture shares the ledger";
const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-timeline-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const T0 = 1_800_000_000_000;
const stamp = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1e6 });

/** The test case of the scenario as recorded: its attempt's id and the ids of its test steps, in order. */
function attemptOf(envelopes: readonly Envelope[], name: string) {
  const pickle = must(envelopes.find((e) => e.pickle?.name === name)?.pickle);
  const testCase = must(envelopes.find((e) => e.testCase?.pickleId === pickle.id)?.testCase);
  const started = must(envelopes.find((e) => e.testCaseStarted?.testCaseId === testCase.id)?.testCaseStarted);
  return { id: started.id, steps: testCase.testSteps.map((step) => step.id) };
}

/**
 * The scenario given round times, so a position reads as its percentage of 100 ms. Its test steps are three set-up
 * hooks, a When with two HTTP calls (15–30 ms and 35–55 ms), two Thens and two tear-down hooks.
 */
function retimed(): Envelope[] {
  const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
  const { id, steps } = attemptOf(envelopes, NAME);
  const times: [number, number][] = [[0, 1], [1, 1], [2, 1], [10, 50], [60, 10], [70, 10], [80, 5], [90, 10]];
  const calls = [[30, 15], [55, 20]];
  let call = 0;
  return envelopes.map((envelope): Envelope => {
    const { testCaseStarted, testStepStarted, testStepFinished, testCaseFinished, attachment } = envelope;
    if (testCaseStarted?.id === id) return { testCaseStarted: { ...testCaseStarted, timestamp: stamp(T0) } };
    if (testCaseFinished?.testCaseStartedId === id) return { testCaseFinished: { ...testCaseFinished, timestamp: stamp(T0 + 100) } };
    if (testStepStarted?.testCaseStartedId === id) {
      const [at] = must(times[steps.indexOf(testStepStarted.testStepId)]);
      return { testStepStarted: { ...testStepStarted, timestamp: stamp(T0 + at) } };
    }
    if (testStepFinished?.testCaseStartedId === id) {
      const [at, for_] = must(times[steps.indexOf(testStepFinished.testStepId)]);
      return {
        testStepFinished: {
          ...testStepFinished,
          timestamp: stamp(T0 + at + for_),
          testStepResult: { ...testStepFinished.testStepResult, duration: stamp(for_) },
        },
      };
    }
    if (attachment?.testCaseStartedId === id && attachment.mediaType.includes("http-exchange")) {
      const [end, durationMs] = must(calls[call++]);
      const body = JSON.stringify({ ...JSON.parse(attachment.body), durationMs });
      return { attachment: { ...attachment, body, timestamp: stamp(T0 + must(end)) } };
    }
    return envelope;
  });
}

interface Call {
  end: number;
  durationMs: number;
  method: string;
  template: string;
  status: number;
}

const call = (end: number, durationMs: number, more: Partial<Call> = {}): Call => ({
  end,
  durationMs,
  method: "GET",
  template: "/orders/{id}",
  status: 200,
  ...more,
});

/** The retimed scenario, its When step having made these calls in place of its own two. */
function withCalls(calls: readonly Call[]): Envelope[] {
  const envelopes = retimed();
  const { id, steps } = attemptOf(envelopes, NAME);
  const own = (envelope: Envelope): boolean =>
    envelope.attachment?.testCaseStartedId === id && envelope.attachment.testStepId === steps[3];
  const record = must(envelopes.find((e) => own(e) && e.attachment?.mediaType.includes("http-exchange"))?.attachment);
  const made = calls.map(({ end, durationMs, method, template, status }): Envelope => {
    const body = JSON.stringify({ ...JSON.parse(record.body), method, template, status, durationMs });
    return { attachment: { ...record, body, timestamp: stamp(T0 + end) } };
  });
  const kept = envelopes.filter((envelope) => !own(envelope));
  const at = kept.findIndex((e) => e.testStepFinished?.testCaseStartedId === id && e.testStepFinished.testStepId === steps[3]);
  return [...kept.slice(0, at), ...made, ...kept.slice(at)];
}

/** The scenario cut down to one of its test steps. */
function oneStep(envelopes: readonly Envelope[], index: number): Envelope[] {
  const { id, steps } = attemptOf(envelopes, NAME);
  const only = steps[index];
  return envelopes
    .filter((envelope) => {
      const of = envelope.testStepStarted ?? envelope.testStepFinished ?? envelope.attachment;
      return of?.testCaseStartedId !== id || of.testStepId === only;
    })
    .map((envelope): Envelope => {
      const testCase = envelope.testCase;
      return testCase?.testSteps.some((step) => step.id === only)
        ? { testCase: { ...testCase, testSteps: testCase.testSteps.filter((step) => step.id === only) } }
        : envelope;
    });
}

const scheduled = async (envelopes: readonly Envelope[], key = SCENARIO.key) => {
  const scheduler = manualScheduler();
  const document = await openReport(dir, RUN, `#/s/${key}`, envelopes, {}, scheduler);
  return { document, tick: () => scheduler.flush() };
};

const tabs = (document: ReportDocument): HTMLElement[] =>
  [...document.querySelectorAll('[role="tab"]')] as unknown as HTMLElement[];
const tabNames = (document: ReportDocument): string[] => tabs(document).map((tab) => tab.textContent ?? "");
const all = (within: ReportDocument | Element, selector: string): HTMLElement[] =>
  [...within.querySelectorAll(selector)] as unknown as HTMLElement[];

async function timeline(envelopes: readonly Envelope[] = retimed()) {
  const page = await scheduled(envelopes);
  must(tabs(page.document).find((tab) => tab.textContent === "Timeline")).click();
  await page.tick();
  const view = must(page.document.querySelector(".tl"));
  return { ...page, view };
}

const squash = (text: string | null): string => (text ?? "").replace(/\s+/g, " ").trim();
const place = (bar: Element): string => (bar.getAttribute("style") ?? "").replace(/\s+/g, "");

describe("a scenario's Timeline", () => {
  it("is a view beside the steps, which stay the one shown", async () => {
    const { document } = await scheduled(retimed());
    expect(tabNames(document).slice(0, 3)).toEqual(["Steps", "Timeline", "Details"]);
    expect(tabs(document)[0]?.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".tl")).toBeNull();
  });

  it("has a lane for each hook and step, in the order they ran, placed by start and duration", async () => {
    const { view } = await timeline();
    const lanes = all(view, ".tl-lane");
    expect(lanes).toHaveLength(8);
    const names = lanes.map((lane) => squash(must(lane.querySelector(".tl-name")).textContent));
    expect(names[3]).toBe("When I ask the cafe for a latte and the loyalty service for the card of Maya");
    expect(names[4]).toBe("Then the card is Maya's, with 4 stamps");
    expect(names[7]).toContain("Autometa: scenario cleanups");
    const bars = lanes.map((lane) => place(must(lane.querySelector(".tl-step"))));
    expect(bars[0]).toBe("left:0%;width:1%;");
    expect(bars[3]).toBe("left:10%;width:50%;");
    expect(bars[7]).toBe("left:90%;width:10%;");
    expect(all(view, ".tl-axis span").map((tick) => tick.textContent)).toEqual(["0", "20 ms", "40 ms", "60 ms", "80 ms", "100 ms"]);
  });

  it("draws each HTTP exchange in its step's lane, from its request's start to its response's end", async () => {
    const { view } = await timeline();
    const lanes = all(view, ".tl-lane");
    expect(all(view, ".tl-http-bar")).toHaveLength(2);
    const [first, second] = all(must(lanes[3]), ".tl-http-bar");
    expect(place(must(first))).toBe("left:15%;width:15%;");
    expect(place(must(second))).toBe("left:35%;width:20%;");
    expect(first?.getAttribute("aria-label")).toBe(
      "GET /menu/latte, status 200: 15 ms, starting after 15 ms, in When I ask the cafe for a latte and the loyalty service for the card of Maya"
    );
    expect(squash(must(lanes[3]).textContent)).toContain("GET/menu/latte200");
  });

  it("has a key for its two kinds of bar", async () => {
    const { view } = await timeline();
    expect(squash(must(view.querySelector(".tl-key")).textContent)).toBe("Hook or stepHTTP request");
  });

  it("reads a bar from the keyboard: one Tab stop, then the arrows, Home and End", async () => {
    const { view, tick } = await timeline();
    const bars = all(view, ".tl-bar");
    expect(bars).toHaveLength(10);
    expect(bars.map((bar) => bar.getAttribute("tabIndex")).indexOf("0")).toBe(0);
    expect(bars.filter((bar) => bar.getAttribute("tabIndex") === "0")).toHaveLength(1);
    let focused: HTMLElement | undefined;
    for (const bar of bars) bar.focus = () => { focused = bar; };
    const read = (): string => view.querySelector("p.tl-read")?.textContent ?? "";
    const key = async (at: number, name: string): Promise<void> => {
      const window_ = must(bars[0]).ownerDocument.defaultView as unknown as { Event: typeof Event };
      const event = new window_.Event("keydown", { bubbles: true });
      Object.assign(event, { key: name });
      must(bars[at]).dispatchEvent(event);
      await tick();
    };
    await key(3, "ArrowDown");
    expect(focused === bars[4]).toBe(true);
    expect(read()).toBe(bars[4]?.getAttribute("aria-label"));
    expect(read()).toContain("GET /menu/latte");
    expect(bars[4]?.getAttribute("tabIndex")).toBe("0");
    await key(4, "End");
    expect(focused === bars[9]).toBe(true);
    await key(9, "Home");
    expect(focused === bars[0]).toBe(true);
    expect(read()).toContain("1 ms, from the start");
  });

  it("shows nothing of a request or response beyond the exchange's line, and no secret in that", async () => {
    const secret = "sk_live_timelinesecret";
    const bearer = "Bearer abcdefghijklmnop1234";
    const envelopes = retimed().map((envelope): Envelope => {
      const { attachment } = envelope;
      if (attachment?.mediaType !== "text/plain" || attachment.fileName !== "GET /menu/latte 200") return envelope;
      return {
        attachment: {
          ...attachment,
          fileName: `GET /menu/latte?token=${secret} 200`,
          body: `${attachment.body}\n> authorization: ${bearer}\n{"card":"${secret}"}`,
        },
      };
    });
    const { view } = await timeline(envelopes);
    const shown = view.outerHTML;
    expect(shown).toContain("token=•••• redacted");
    expect(shown).not.toContain(secret);
    expect(shown).not.toContain("abcdefghijklmnop");
    expect(shown).not.toContain("api-key");
    expect(shown).not.toContain("CAFE_API_KEY");
  });

  it("draws a real run's recorded exchanges inside their step's lane", async () => {
    const { view } = await timeline(fixtureEnvelopes(`${RUN}.ndjson`));
    const lane = must(all(view, ".tl-lane")[3]);
    const step = must(lane.querySelector(".tl-step"));
    const figure = (bar: Element, name: "left" | "width"): number =>
      Number(new RegExp(`${name}:([\\d.]+)%`).exec(place(bar))?.[1]);
    const exchanges = all(lane, ".tl-http-bar");
    expect(exchanges).toHaveLength(2);
    for (const bar of exchanges) {
      expect(figure(bar, "left")).toBeGreaterThanOrEqual(figure(step, "left"));
      expect(figure(bar, "left") + figure(bar, "width")).toBeLessThanOrEqual(100);
    }
  });

  it("keeps hooks and steps that started in the same millisecond in the order the stream ran them", async () => {
    const { view } = await timeline(fixtureEnvelopes(`${RUN}.ndjson`));
    const names = all(view, ".tl-lane").map((lane) => squash(must(lane.querySelector(".tl-name")).textContent));
    expect(names.slice(3)).toEqual([
      "When I ask the cafe for a latte and the loyalty service for the card of Maya",
      "Then the card is Maya's, with 4 stamps",
      "And the ledger lists the cafe call and then the loyalty call",
      expect.stringMatching(/^After at src/),
      "After Autometa: scenario cleanups",
    ]);
  });

  it("lists a step that did not run where it stands, with no bar", async () => {
    const envelopes = retimed();
    const { id, steps } = attemptOf(envelopes, NAME);
    const { view } = await timeline(
      envelopes.map((envelope): Envelope => {
        const finished = envelope.testStepFinished;
        if (finished?.testCaseStartedId !== id || finished.testStepId !== steps[4]) return envelope;
        return {
          testStepFinished: {
            ...finished,
            testStepResult: { status: "SKIPPED" as never, duration: stamp(0) },
          },
        };
      })
    );
    const lane = must(all(view, ".tl-lane")[4]);
    expect(squash(lane.textContent)).toContain("the card is Maya's");
    expect(squash(lane.textContent)).toContain("not run");
    expect(lane.querySelector(".tl-bar") === null).toBe(true);
  });

  it("is not offered for a scenario with one step and no requests", async () => {
    const { document } = await scheduled(oneStep(fixtureEnvelopes(`${RUN}.ndjson`), 4));
    expect(tabNames(document)).toContain("Details");
    expect(tabNames(document)).not.toContain("Timeline");
  });

  it("is not offered for one step with one request: the steps view already says it", async () => {
    const { document } = await scheduled(oneStep(withCalls([call(30, 15)]), 3));
    expect(tabNames(document)).toContain("Details");
    expect(tabNames(document)).not.toContain("Timeline");
  });

  it("is offered for one step with three requests", async () => {
    const { document } = await scheduled(oneStep(withCalls([call(20, 2), call(30, 2), call(40, 2)]), 3));
    expect(tabNames(document)).toContain("Timeline");
  });
});

/** Forty polls, a millisecond apart from 10 ms into the scenario; the 21st is the slowest, at 3 ms. */
const polls = (status: (at: number) => number = () => 200): Call[] =>
  Array.from({ length: 40 }, (_, at) => call(11 + at, at === 20 ? 3 : 1, { status: status(at) }));

const WHEN = "When I ask the cafe for a latte and the loyalty service for the card of Maya";

describe("repeated requests in a step's lane", () => {
  const lane = (view: Element): HTMLElement => must(all(view, ".tl-lane")[3]);
  const requestRows = (view: Element): HTMLElement[] => all(lane(view), ".tl-http");
  const toggle = (view: Element): HTMLElement => must(all(lane(view), ".tl-fold")[0]);

  it("fold to one row that says how many, and the slowest", async () => {
    const { view } = await timeline(withCalls(polls()));
    expect(requestRows(view)).toHaveLength(1);
    const row = must(requestRows(view)[0]);
    expect(squash(row.textContent)).toContain("GET/orders/{id}× 40");
    expect(squash(row.textContent)).toContain("slowest 3 ms");
    expect(squash(must(row.querySelector(".dur")).textContent)).toBe("40 ms");
    expect(all(row, ".tl-tick")).toHaveLength(40);
    expect(place(must(row.querySelector(".tl-bar")))).toBe("left:10%;width:40%;");
    expect(place(must(all(row, ".tl-tick")[10]))).toBe("left:25%;");
    expect(toggle(view).getAttribute("aria-expanded")).toBe("false");
    expect(squash(toggle(view).textContent)).toBe("Show calls");
  });

  it("read as one bar: the count, the span, the slowest and how many are flagged", async () => {
    const { view } = await timeline(withCalls(polls((at) => (at < 2 ? 404 : 200))));
    expect(must(requestRows(view)[0]?.querySelector(".tl-bar")).getAttribute("aria-label")).toBe(
      `40 GET /orders/{id} requests over 40 ms, starting after 10 ms, slowest 3 ms, 2 flagged, in ${WHEN}`
    );
  });

  it("mark a flagged call on the folded strip", async () => {
    const { view } = await timeline(withCalls(polls((at) => (at === 7 ? 503 : 200))));
    const row = must(requestRows(view)[0]);
    const ticks = all(row, ".tl-tick");
    expect(ticks.map((tick) => tick.classList.contains("flagged")).indexOf(true)).toBe(7);
    expect(all(row, ".tl-tick.flagged")).toHaveLength(1);
    expect(squash(row.textContent)).toContain("1 flagged");
  });

  it("name the flagged mark in the key only when a folded run has one", async () => {
    const key = (view: Element): string => squash(must(view.querySelector(".tl-key")).textContent);
    const flagged = await timeline(withCalls(polls((at) => (at === 7 ? 503 : 200))));
    expect(key(flagged.view)).toBe("Hook or stepHTTP requestError status or no response");
    const clean = await timeline(withCalls(polls()));
    expect(key(clean.view)).toBe("Hook or stepHTTP request");
  });

  it("unfold into their calls, and fold again", async () => {
    const { view, tick } = await timeline(withCalls(polls()));
    toggle(view).click();
    await tick();
    expect(all(lane(view), ".tl-call")).toHaveLength(40);
    expect(toggle(view).getAttribute("aria-expanded")).toBe("true");
    expect(squash(toggle(view).textContent)).toBe("Hide calls");
    const bars = all(view, ".tl-bar");
    expect(bars.filter((bar) => bar.getAttribute("tabIndex") === "0")).toHaveLength(1);
    toggle(view).click();
    await tick();
    expect(all(lane(view), ".tl-call")).toHaveLength(0);
    expect(all(view, ".tl-bar").filter((bar) => bar.getAttribute("tabIndex") === "0")).toHaveLength(1);
  });

  it("do not fold two paths that take turns", async () => {
    const { view } = await timeline(
      withCalls(Array.from({ length: 6 }, (_, at) => call(12 + at * 5, 1, { template: at % 2 ? "/stock" : "/orders/{id}" })))
    );
    expect(requestRows(view)).toHaveLength(6);
    expect(all(lane(view), ".tl-fold")).toHaveLength(0);
  });

  it("do not fold a run of two, and do fold a run of three", async () => {
    const two = await timeline(withCalls([call(20, 2), call(30, 2)]));
    expect(requestRows(two.view)).toHaveLength(2);
    expect(all(lane(two.view), ".tl-fold")).toHaveLength(0);
    const three = await timeline(withCalls([call(20, 2), call(30, 2), call(40, 2)]));
    expect(requestRows(three.view)).toHaveLength(1);
  });

  it("do not fold one method into another", async () => {
    const { view } = await timeline(withCalls([call(20, 2), call(30, 2, { method: "DELETE" }), call(40, 2)]));
    expect(requestRows(view)).toHaveLength(3);
  });
});
