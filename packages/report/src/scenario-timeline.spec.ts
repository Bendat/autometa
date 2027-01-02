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

  it("is not offered for a scenario with one timed item", async () => {
    const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
    const { id, steps } = attemptOf(envelopes, NAME);
    const only = steps[4];
    const one = envelopes.filter((envelope) => {
      const of = envelope.testStepStarted ?? envelope.testStepFinished ?? envelope.attachment;
      return of?.testCaseStartedId !== id || of.testStepId === only;
    });
    const trimmed = one.map((envelope): Envelope => {
      const testCase = envelope.testCase;
      return testCase?.testSteps.some((step) => step.id === only)
        ? { testCase: { ...testCase, testSteps: testCase.testSteps.filter((step) => step.id === only) } }
        : envelope;
    });
    const { document } = await scheduled(trimmed);
    expect(tabNames(document)).toContain("Details");
    expect(tabNames(document)).not.toContain("Timeline");
  });
});
