// The assertion ticks on a scenario's Timeline, read as a reader would in the built report app.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";
import { attemptOf, must, retimed, T0, stamp, RUN, NAME, WHEN } from "./__tests__/timeline.js";
import type { AssertionRow } from "./app/assertions.js";
import { ASSERTION_MEDIA_TYPE } from "./app/media-types.js";

const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-timeline-assertions-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A record as the recorder attaches it, `at` milliseconds into the scenario, or with no time at all. */
interface Made {
  at?: number;
  row: Partial<AssertionRow> & { durationMs?: number };
}

const passed = (at: number, label = "status"): Made => ({ at, row: { label } });
const failed = (at: number, label = "total", mode: "hard" | "soft" = "hard"): Made => ({
  at,
  row: { label, passed: false, mode, failure: { message: `${label} differs`, expected: 1, actual: 2 } },
});

/** The retimed scenario, its When step (10 to 60 ms) having made these assertions. */
function withAssertions(made: readonly Made[]): Envelope[] {
  const envelopes = retimed();
  const { id, steps } = attemptOf(envelopes, NAME);
  const records = made.map(
    ({ at, row }): Envelope =>
      ({
        attachment: {
          testCaseStartedId: id,
          testStepId: steps[3],
          mediaType: ASSERTION_MEDIA_TYPE,
          contentEncoding: "IDENTITY",
          body: JSON.stringify({ version: 1, matcher: "toBe", mode: "hard", passed: true, ...row }),
          ...(at === undefined ? {} : { timestamp: stamp(T0 + at) }),
        },
      }) as unknown as Envelope
  );
  const end = envelopes.findIndex((e) => e.testStepFinished?.testCaseStartedId === id && e.testStepFinished.testStepId === steps[3]);
  return [...envelopes.slice(0, end), ...records, ...envelopes.slice(end)];
}

const all = (within: ReportDocument | Element, selector: string): HTMLElement[] =>
  [...within.querySelectorAll(selector)] as unknown as HTMLElement[];
const place = (mark: Element): string => (mark.getAttribute("style") ?? "").replace(/\s+/g, "");
const label = (mark: Element): string => mark.getAttribute("aria-label") ?? "";

async function timeline(made: readonly Made[]) {
  const scheduler = manualScheduler();
  const document = await openReport(dir, RUN, `#/s/${SCENARIO.key}`, withAssertions(made), {}, scheduler);
  must(all(document, '[role="tab"]').find((tab) => tab.textContent === "Timeline")).click();
  await scheduler.flush();
  const view = must(document.querySelector(".tl"));
  const lane = must(all(view, ".tl-lane")[3]);
  const read = (): string => view.querySelector("p.tl-read")?.textContent ?? "";
  return { view, lane, read, marks: () => all(lane, ".tl-as"), tick: () => scheduler.flush() };
}

const key = (view: Element): string => (view.querySelector(".tl-key")?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("assertions on a step's lane", () => {
  it("are ticks at their times, on the step's own track", async () => {
    const { lane, marks } = await timeline([passed(20), passed(45, "total")]);
    expect(marks().map(place)).toEqual(["left:20%;width:0%;", "left:45%;width:0%;"]);
    const track = must(lane.querySelector(".tl-step")?.parentElement);
    expect(all(track, ".tl-as")).toHaveLength(2);
  });

  it("are quiet when passed, and marked when failed", async () => {
    const { marks } = await timeline([passed(20), failed(45)]);
    const [quiet, wrong] = marks();
    expect(quiet?.classList.contains("passed")).toBe(true);
    expect(quiet?.classList.contains("failed")).toBe(false);
    expect(wrong?.classList.contains("failed")).toBe(true);
    expect(wrong?.classList.contains("soft")).toBe(false);
  });

  it("mark a soft failure as one, and say so", async () => {
    const { marks } = await timeline([failed(30, "total", "soft")]);
    expect(marks()[0]?.className).toContain("failed soft");
    expect(label(must(marks()[0]))).toBe(`total, soft failure at 30 ms, in ${WHEN}`);
  });

  it("stay inside their step's bar", async () => {
    const { marks } = await timeline([passed(8), passed(75, "late")]);
    expect(marks().map(place)).toEqual(["left:10%;width:0%;", "left:60%;width:0%;"]);
  });

  it("draw one with a duration as a span that ends at its time", async () => {
    const { marks } = await timeline([{ at: 50, row: { label: "order is ready", mode: "polled", durationMs: 30 } }]);
    expect(place(must(marks()[0]))).toBe("left:20%;width:30%;");
    expect(label(must(marks()[0]))).toBe(`order is ready, passed, took 30 ms, starting after 20 ms, in ${WHEN}`);
  });

  it("group forty passing ones, and keep a failure among them apart", async () => {
    const made = Array.from({ length: 40 }, (_, at) => passed(11 + at));
    made.splice(20, 0, failed(30.5));
    const { marks } = await timeline(made);
    expect(marks()).toHaveLength(3);
    const [before, wrong, after] = marks();
    expect(before?.classList.contains("group")).toBe(true);
    expect(before?.textContent).toBe("20");
    expect(place(must(before))).toBe("left:11%;width:19%;");
    expect(label(must(before))).toBe(`20 assertions passed, between 11 ms and 30 ms, in ${WHEN}`);
    expect(wrong?.classList.contains("failed")).toBe(true);
    expect(after?.textContent).toBe("20");
  });

  it("group ticks that would overlap, however few", async () => {
    const { marks } = await timeline([passed(20), passed(20), passed(40)]);
    expect(marks().map((mark) => mark.textContent)).toEqual(["2", ""]);
  });

  it("never merge failures, and set those at one instant side by side", async () => {
    const { marks } = await timeline([failed(30, "a", "soft"), failed(30, "b", "soft"), failed(30, "c", "soft")]);
    expect(marks()).toHaveLength(3);
    expect(marks().map((mark) => /margin-left:(\d+)px/.exec(place(mark))?.[1])).toEqual([undefined, "8", "16"]);
  });

  it("leave out a record with no time, and the rows that only count others", async () => {
    const { view, marks } = await timeline([
      { row: { label: "untimed", passed: false } },
      { at: 50, row: { matcher: "omitted", omitted: { passed: 5 } } },
    ]);
    expect(marks()).toHaveLength(0);
    expect(key(view)).toBe("Hook or stepHTTP request");
  });

  it("are named in the key only when there are some", async () => {
    expect(key((await timeline([passed(20)])).view)).toBe("Hook or stepHTTP requestPassed assertion");
    expect(key((await timeline([failed(20), failed(40, "x", "soft")])).view)).toBe(
      "Hook or stepHTTP requestFailed assertionSoft failure"
    );
  });

  it("read their label, verdict and time when pointed at, never a value", async () => {
    const { view, read, marks, tick } = await timeline([failed(45)]);
    const window_ = view.ownerDocument.defaultView as unknown as { Event: typeof Event };
    must(marks()[0]).dispatchEvent(new window_.Event("mouseenter"));
    await tick();
    expect(read()).toBe(`total, failed at 45 ms, in ${WHEN}`);
    expect(view.outerHTML).not.toContain("differs");
  });

  it("are reached by the arrow keys after their step's bar, with one Tab stop for all", async () => {
    const { view, read, marks, tick } = await timeline([passed(20), failed(45)]);
    const bars = all(view, ".tl-bar");
    const at = bars.indexOf(must(marks()[0]));
    expect(bars[at - 1]?.classList.contains("tl-step")).toBe(true);
    expect(bars.filter((bar) => bar.getAttribute("tabIndex") === "0")).toHaveLength(1);
    expect(marks().map((mark) => mark.getAttribute("role"))).toEqual(["img", "img"]);
    let focused: HTMLElement | undefined;
    for (const bar of bars) bar.focus = () => void (focused = bar);
    const window_ = view.ownerDocument.defaultView as unknown as { Event: typeof Event };
    const event = new window_.Event("keydown", { bubbles: true });
    Object.assign(event, { key: "ArrowRight" });
    must(marks()[0]).dispatchEvent(event);
    await tick();
    expect(focused === marks()[1]).toBe(true);
    expect(read()).toBe(label(must(marks()[1])));
    expect(marks()[1]?.getAttribute("tabIndex")).toBe("0");
  });

  it("show their detail in place when clicked", async () => {
    const { read, marks, tick } = await timeline([passed(20), failed(45)]);
    must(marks()[1]).click();
    await tick();
    expect(read()).toBe(`total, failed at 45 ms, in ${WHEN}`);
    expect(marks()[1]?.getAttribute("tabIndex")).toBe("0");
  });
});
