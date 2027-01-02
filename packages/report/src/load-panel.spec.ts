// The Load panel in the built report app (PF32): a report is built from a load's stream, opened in a DOM, and read
// like a reader would.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import type { LoadSummaryRecord } from "@autometa/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureEnvelopes } from "./__tests__/helpers.js";
import {
  cafeLoad,
  groupOf,
  loadOnlyEnvelopes,
  spread,
  stepFiguresOf,
  type StepRun,
} from "./__tests__/load-summary.js";
import { ALONE, UNDER, cafeWithPeriods, periodOf } from "./__tests__/load-periods.js";
import { cafeOverTime, cafeSeries, FIELDS } from "./__tests__/load-series.js";
import { manualScheduler, openReport } from "./__tests__/open.js";
import { verdictOf } from "./app/load-summary.js";
import type { ReportDocument } from "./__tests__/open.js";
import { gateOf } from "./app/load-summary.js";
import { LOAD_SUMMARY_MEDIA_TYPE } from "./app/media-types.js";

/** The value, which the test knows is there: it fails the test plainly when it is not. */
function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("expected a value");
  return value;
}

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-load-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

// The page's timers and animation frames run when a test says so (`manualScheduler`): a fixed wait after a click was a
// race a busy CI runner lost. Each report opened gets its own; `tick` runs what the latest has scheduled.
let scheduler = manualScheduler();
const scheduled = (): ReturnType<typeof manualScheduler> => (scheduler = manualScheduler());
const open = (
  record: LoadSummaryRecord = cafeLoad(),
  hash = "#/x/load"
): Promise<ReportDocument> =>
  openReport(dir, "load", hash, loadOnlyEnvelopes(record), {}, scheduled());
const tick = (): Promise<void> => scheduler.flush();
const text = (document: ReportDocument): string =>
  document.getElementById("app")?.textContent ?? "";
const headerTabs = (document: ReportDocument): string[] =>
  [...document.querySelectorAll("nav.tabs a")].map(
    (link) => link.textContent?.trim() ?? ""
  );
const all = (document: ReportDocument, selector: string): HTMLElement[] =>
  [...document.querySelectorAll(selector)] as unknown as HTMLElement[];
const section = (
  document: ReportDocument,
  name: string
): HTMLElement | undefined => all(document, `section[aria-label="${name}"]`)[0];
const buttons = (document: ReportDocument): HTMLElement[] =>
  all(document, "button");
const press = async (
  document: ReportDocument,
  words: string | RegExp
): Promise<void> => {
  const found = buttons(document).find((button) =>
    typeof words === "string"
      ? (button.textContent ?? "").includes(words)
      : words.test(button.textContent ?? "")
  );
  expect(found, `button ${String(words)}`).toBeDefined();
  found?.click();
  await tick();
};
const scenarioRows = (document: ReportDocument): string[] =>
  all(document, ".ld-scenario .ld-name > span:first-child").map(
    (name) => name.textContent ?? ""
  );
const openScenario = async (
  document: ReportDocument,
  name: string
): Promise<void> => {
  await press(document, /^Scenarios/);
  // The list opens on the scenarios that need attention: a quiet one is under All.
  if (!all(document, ".ld-scenario").some((row) => row.textContent?.includes(name))) {
    await press(document, /^All · /);
  }
  all(document, ".ld-scenario")
    .find((row) => row.textContent?.includes(name))
    ?.click();
  await tick();
};

const passing = (): LoadSummaryRecord =>
  cafeLoad({
    thresholds: cafeLoad().thresholds.map((outcome) => ({
      ...outcome,
      passed: true,
    })),
  });

const threeFailed = (): LoadSummaryRecord =>
  cafeLoad({
    thresholds: [
      ...cafeLoad().thresholds,
      {
        target: "run",
        metric: "errorRate",
        bound: "< 0.9%",
        comparison: "<",
        figure: 0.009,
        measured: 0.01,
        passed: false,
      },
      {
        target: "scenario",
        name: "Order a coffee",
        metric: "p99",
        bound: "< 1.8s",
        comparison: "<",
        figure: 1800,
        measured: 2090,
        passed: false,
      },
    ],
  });

describe("the Load tab", () => {
  it("is offered when the run carries a load summary, and not otherwise", async () => {
    expect(headerTabs(await open())).toContain("Load");
    const functional = await openReport(dir, "cafe-run", "#/", undefined, {}, scheduled());
    expect(headerTabs(functional)).not.toContain("Load");
  });

  it("is the Overview of a load with no scenarios, and nothing says nothing ran", async () => {
    const document = await open(cafeLoad(), "#/");
    expect(section(document, "Load verdict")?.textContent).toContain("Failed");
    expect(text(document)).not.toContain("0 scenarios");
    const features = await open(cafeLoad(), "#/features");
    expect(text(features)).not.toContain("0 scenarios");
    expect(text(features)).toContain("See what the load measured.");
  });

  it("is one quiet line on the Overview of a run that has scenarios too", async () => {
    const envelopes = fixtureEnvelopes("cafe-run.ndjson") as Envelope[];
    const finished = envelopes.findIndex(
      (envelope) => envelope.testRunFinished
    );
    const attachment = {
      attachment: {
        mediaType: LOAD_SUMMARY_MEDIA_TYPE,
        body: JSON.stringify(passing()),
        contentEncoding: "IDENTITY",
      },
    } as Envelope;
    const document = await openReport(dir, "both", "#/", [
      ...envelopes.slice(0, finished),
      attachment,
      ...envelopes.slice(finished),
    ], {}, scheduled());
    const line = all(document, ".load-line");
    expect(line).toHaveLength(1);
    expect(line[0]?.textContent).toContain(
      "Load: passed. All 4 thresholds held · 2 scenarios flagged"
    );
    expect(line[0]?.querySelector("a")?.getAttribute("href")).toBe("#/x/load");
  });
});

describe("a failed load", () => {
  it("leads with the threshold furthest past its bound", async () => {
    const lead = section(await open(), "Threshold failed")?.textContent ?? "";
    expect(lead).toContain("the order is ready within 3 minutes");
    expect(lead).toContain("1.55 s against < 1s");
    expect(lead).toContain("55% over the bound");
    expect(lead).not.toContain("more failed");
  });

  it("lists the failed thresholds in the verdict's gate line, and shows the pressed one's evidence (D-218 L3)", async () => {
    const document = await open(threeFailed());
    expect(all(document, ".ld-lead")).toHaveLength(1);
    const gate = must(all(document, ".gate-line")[0]);
    const rows = [...gate.querySelectorAll(".lg-rows > .lg-row")] as unknown as HTMLElement[];
    expect(rows).toHaveLength(3);
    // Each row: one chip without a name, the name on the row.
    expect(rows.map((row) => row.querySelector(".chip")?.textContent ?? "")).toContain("Failed · run errorRate 1.0%");
    expect(gate.textContent).toContain("3 held · run errorRate, scenario p95, request p95");
    expect(text(document)).not.toContain("more failed");
    must(rows.find((row) => row.textContent?.includes("run errorRate"))?.querySelector<HTMLElement>(".row-body")).click();
    await tick();
    expect(all(document, ".ld-lead")).toHaveLength(1);
    expect(
      section(document, "Threshold failed")?.querySelector(".ld-figure")
        ?.textContent
    ).toBe("1.0% against < 0.9%");
  });

  it("opens the step its evidence names", async () => {
    const document = await open();
    await press(document, "Outside requests");
    expect(text(document)).toContain("outside requests 800");
    expect(all(document, ".ld-hist")).toHaveLength(2);
  });
});

describe("a passing load with flags", () => {
  it("says so in one line, which filters the scenarios to those that need attention", async () => {
    const record = passing();
    const quiet = {
      ...must(record.scenarios[1]),
      scenario: "Pay the bill",
      errors: 0,
    };
    const document = await open({
      ...record,
      scenarios: [...record.scenarios, quiet],
    });
    const verdict = section(document, "Load verdict")?.textContent ?? "";
    expect(verdict).toContain("All 4 thresholds held.");
    // The flag line: amber chips, worth a look, not failing (DL21).
    expect(verdict).toContain("Worth a look, not failing:");
    expect(verdict).toContain("Errors · 2");
    expect(verdict).toContain("4 held");
    expect(section(document, "Threshold failed")).toBeUndefined();
    expect(scenarioRows(document)).toEqual([]);
    await press(document, "Show in scenarios");
    // Worst first (D-217): failed iterations come before steps with their time outside requests.
    expect(scenarioRows(document)).toEqual(["Read the menu", "Order a coffee"]);
    await press(document, "All · 3");
    expect(scenarioRows(document)).toContain("Pay the bill");
  });

  it("says nothing more when nothing is flagged", async () => {
    const record = passing();
    const document = await open({
      ...record,
      scenarios: [],
      steps: [],
      errors: {},
      iterations: 200,
    });
    const verdict = section(document, "Load verdict")?.textContent ?? "";
    expect(verdict).toContain("All 4 thresholds held.");
    expect(verdict).not.toContain("flagged");
  });
});

describe("a scenario", () => {
  it("shows where each step's time goes, in figures that add up, and flags waiting", async () => {
    const document = await open();
    await openScenario(document, "Order a coffee");
    const steps = text(document);
    expect(steps).toContain(
      "The step's wall time, mean 1,000 ms: getOrder 200 (4 calls) · outside requests 800"
    );
    expect(steps).toContain("Outside requests · 80%");
    expect(steps).toContain("Percentiles don't add");
    expect(steps).toContain("Iteration time, from when the iteration was due");
    // One disclosure idiom (D-218 L6): the operations open like the distribution and every section.
    expect(steps).toContain("Operations1 operation · 200 ms of 1,000 ms");
    expect(steps).not.toContain("The request, as the client timed it");
    await press(document, /^Operations1 operation/);
    expect(
      all(document, ".step .ld-op .disc-btn").map((row) => row.textContent)
    ).toContain("getOrder400 calls · p95 68 ms 200 × 400");
    await press(document, /^getOrder400 calls/);
    expect(text(document)).toContain("The request, as the client timed it");
  });

  it("draws how long its iterations took, readable by keyboard, filtering nothing", async () => {
    const document = await open();
    await openScenario(document, "Order a coffee");
    expect(text(document)).toContain(
      "How long each iteration took · faster ← → slower"
    );
    expect(text(document)).toContain(
      "Filtering by a range needs per-iteration samples, which the load does not keep."
    );
    const bars = all(document, ".ld-bars [role=img]");
    expect(bars.length).toBeGreaterThan(1);
    for (const bar of bars) {
      expect(bar.getAttribute("aria-label")).toMatch(
        /s · [\d,]+ iterations? \((<1|\d+)%\)/
      );
    }
    const from = bars.findIndex((bar) => bar.getAttribute("tabIndex") === "0");
    let focused: HTMLElement | undefined;
    for (const bar of bars) {
      bar.focus = () => {
        focused = bar;
      };
    }
    const key = new (
      document.defaultView as unknown as { Event: typeof Event }
    ).Event("keydown", { bubbles: true });
    Object.assign(key, { key: "ArrowRight" });
    must(bars[from]).dispatchEvent(key);
    await tick();
    expect(focused).toBe(bars[from + 1]);
    expect(bars[from + 1]?.getAttribute("tabIndex")).toBe("0");
    const rows = scenarioRows(document);
    must(bars[from]).click();
    await tick();
    expect(scenarioRows(document)).toEqual(rows);
  });
});

describe("what slow iterations spend their time on (D-216)", () => {
  /** The poll step: its typical runs are mostly getOrder, its slow ones mostly its own code. */
  const withParts = (record: LoadSummaryRecord): LoadSummaryRecord => {
    const runs: StepRun[] = [
      ...spread(80, 400, 900).map((ms) => ({ ms, operations: { getOrder: ms * 0.8 } })),
      ...spread(20, 1100, 1600).map((ms) => ({ ms, operations: { getOrder: 200 } })),
    ];
    return {
      ...record,
      steps: record.steps.map((step, at) =>
        at === 1 ? { ...step, ...stepFiguresOf(runs, { text: "< 1s", figure: 1000 }) } : step
      ),
    };
  };
  /** The mix under the failed step in the scenario list (the lead card has one too). */
  const mix = (document: ReportDocument): HTMLElement | undefined =>
    all(document, ".ld-scenarios .ld-parts")[0];

  it("shows the slow iterations' parts against the typical ones under a step that failed its bound", async () => {
    const document = await open(withParts(cafeLoad()));
    await openScenario(document, "Order a coffee");
    const figure = must(mix(document));
    expect(figure.textContent).toContain(
      "What the iterations over the bound spend their time on, against typical iterations"
    );
    expect(section(document, "Threshold failed")?.querySelector(".ld-parts")).toBeTruthy();
    const bars = [...figure.querySelectorAll(".ld-parts-track")].map(
      (bar) => bar.getAttribute("aria-label") ?? ""
    );
    expect(bars).toHaveLength(2);
    expect(must(bars[0])).toMatch(
      /^Typical \(around p50\): \d+ iterations, \d+ ms on average: getOrder \d+ ms \(80%\), outside requests \d+ ms \(20%\)\.$/
    );
    expect(must(bars[1])).toMatch(
      /^Over the bound: 20 iterations, 1\.\d\d s on average: getOrder 200 ms \(\d+%\), outside requests 1\.\d\d s \(\d+%\)\.$/
    );
    // Every part is named with its time beside the bar: the colours are never the only way to tell them apart.
    expect(figure.textContent).toContain("getOrder 200 ms");
  });

  it("says a bar's mean composition when it is hovered or focused, and in its label", async () => {
    const document = await open(withParts(cafeLoad()));
    await openScenario(document, "Order a coffee");
    const poll = must(
      all(document, ".step").find((step) =>
        step.textContent?.includes("the order is ready within")
      )
    );
    must(
      [...poll.querySelectorAll("button")].find(
        (button) => button.textContent?.startsWith("Distribution")
      ) as HTMLElement | undefined
    ).click();
    await tick();
    const labels = [...poll.querySelectorAll(".ld-bars [role=img]")].map(
      (bar) => bar.getAttribute("aria-label") ?? ""
    );
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.some((label) => /· getOrder \d+ ms · outside requests 1\.\d\d s, over the bound$/.test(label))).toBe(true);
  });

  it("waits for the distribution under a step that passed and is not flagged", async () => {
    const document = await open(withParts(passing()));
    await openScenario(document, "Order a coffee");
    const poll = must(
      all(document, ".step").find((step) =>
        step.textContent?.includes("the order is ready within")
      )
    );
    expect(poll.querySelector(".ld-parts")).toBeNull();
    must(
      [...poll.querySelectorAll("button")].find(
        (button) => button.textContent?.startsWith("Distribution")
      ) as HTMLElement | undefined
    ).click();
    await tick();
    expect(poll.querySelector(".ld-parts")?.textContent).toContain("What the iterations over the bound spend");
  });

  describe("in the lead card, for a definition used in more than one place", () => {
    const slowRuns: StepRun[] = [
      ...spread(80, 400, 900).map((ms) => ({ ms, operations: { getOrder: ms * 0.8 } })),
      ...spread(20, 1100, 1600).map((ms) => ({ ms, operations: { getOrder: 200 } })),
    ];
    const fastRuns: StepRun[] = [
      ...spread(80, 100, 200).map((ms) => ({ ms, operations: { getOrder: ms * 0.2 } })),
      ...spread(20, 210, 300).map((ms) => ({ ms, operations: { getOrder: ms * 0.9 } })),
    ];
    /** The poll definition in "Order a coffee", then again in "Read the menu", each with the runs given. */
    const twoPlaces = (first: readonly StepRun[], second: readonly StepRun[]): LoadSummaryRecord => {
      const record = cafeLoad();
      const poll = must(record.steps[1]);
      const bound = { text: "< 1s", figure: 1000 };
      return {
        ...record,
        steps: [
          ...record.steps.map((step, at) => (at === 1 ? { ...step, ...stepFiguresOf(first, bound) } : step)),
          { ...poll, scenario: "Read the menu", index: 9, ...stepFiguresOf(second, bound) },
        ],
      };
    };
    const leadMix = (document: ReportDocument): HTMLElement | null =>
      must(section(document, "Threshold failed")).querySelector(".ld-parts");

    it("takes the slow iterations from the place the lead ranks worst, not the first in the record, and names it", async () => {
      const figure = must(leadMix(await open(twoPlaces(fastRuns, slowRuns))));
      expect(figure.querySelector(".ld-parts-place")?.textContent).toBe("In Read the menu (the slowest of 2 places)");
      expect(figure.querySelector(".ld-parts-place em")?.textContent).toBe("Read the menu");
      // The slow place's parts: 20 iterations over the bound, mostly outside requests.
      expect(figure.textContent).toContain("getOrder 200 ms");
    });

    it("shows none when two places are as bad as each other, rather than guess", async () => {
      expect(leadMix(await open(twoPlaces(slowRuns, slowRuns)))).toBeNull();
    });
  });

  it("shows nothing under a step whose slow iterations spend their time as the typical ones do", async () => {
    const even = spread(100, 400, 1600).map((ms) => ({ ms, operations: { getOrder: ms * 0.2 } }));
    const record = cafeLoad();
    const document = await open({
      ...record,
      steps: record.steps.map((step, at) => (at === 1 ? { ...step, ...stepFiguresOf(even) } : step)),
    });
    await openScenario(document, "Order a coffee");
    expect(mix(document)).toBeUndefined();
  });
});

describe("a busy step in the lead card (D-217)", () => {
  /** The failing poll step calls six operations and three more the record folds; two of its request bounds fail. */
  const busy = (): LoadSummaryRecord => {
    const record = cafeLoad();
    const keys = ["getOrder", "getStatus", "getTable", "getMenu", "getBill", "getTip"];
    const ms = [300, 120, 60, 40, 20, 10];
    return {
      ...record,
      steps: record.steps.map((step, at) =>
        at === 1
          ? {
              ...step,
              operations: keys.map((key, i) => ({ key, count: 100, totalMs: (ms[i] as number) * 100 })),
              otherOperations: { operations: 3, count: 300, totalMs: 500 },
            }
          : step
      ),
      thresholds: [
        ...record.thresholds.filter((outcome) => outcome.target !== "operation"),
        ...keys.slice(0, 4).map((key, i) => ({
          target: "operation" as const,
          name: key,
          metric: "p95",
          bound: "< 200ms",
          comparison: "<" as const,
          figure: 200,
          measured: i < 2 ? 250 : 50,
          passed: i >= 2,
        })),
      ],
    };
  };
  const lead = (document: ReportDocument): HTMLElement => must(section(document, "Threshold failed"));

  it("names each part once, shows four by time and outside requests, and folds the rest", async () => {
    const document = await open(busy());
    const card = lead(document);
    const rows = [...card.querySelectorAll(".ld-list")][0];
    const names = [...must(rows).querySelectorAll(".ld-main")].map((row) => row.textContent);
    expect(names).toEqual(["Outside requests", "getOrder", "getStatus", "getTable", "getMenu"]);
    expect(card.textContent).not.toContain("Order a coffeegetOrder");
    await press(document, "5 other requests · 35 ms");
    expect([...must(rows).querySelectorAll(".ld-main")].map((row) => row.textContent)).toEqual([
      ...names,
      "getBill",
      "getTip",
      "3 more requests the record folds",
    ]);
  });

  it("shows the failed request thresholds and folds the ones that passed", async () => {
    const document = await open(busy());
    const lists = [...lead(document).querySelectorAll(".ld-list")];
    const requests = must(lists[1]);
    expect([...requests.querySelectorAll(".ld-main")].map((row) => row.textContent)).toEqual([
      "Request threshold · failedgetOrder p95",
      "Request threshold · failedgetStatus p95",
    ]);
    await press(document, "2 passed");
    expect(requests.querySelectorAll(".ld-main")).toHaveLength(4);
  });

  it("folds the rest in the step's wall time line too", async () => {
    const document = await open(busy());
    await openScenario(document, "Order a coffee");
    expect(text(document)).toContain(
      "getOrder 300 · getStatus 120 · getTable 60 · getMenu 40 · 5 other requests 35 · outside requests"
    );
  });
});

describe("a large mix, and a stopped load", () => {
  it("opens on the flagged scenarios, searches by operation and shows a page at a time", async () => {
    const record = passing();
    const quiet = Array.from({ length: 30 }, (_, at) => ({
      ...must(record.scenarios[1]),
      scenario: `Book table ${at + 1}`,
      errors: 0,
    }));
    const document = await open({
      ...record,
      scenarios: [...record.scenarios, ...quiet],
    });
    // Collapsed, and on the scenarios that need attention, worst first, once opened (D-217).
    expect(scenarioRows(document)).toEqual([]);
    await press(document, /^Scenarios/);
    expect(scenarioRows(document)).toEqual(["Read the menu", "Order a coffee"]);
    const input = document.querySelector(
      ".ld-tools input"
    ) as unknown as HTMLInputElement;
    const type = async (query: string): Promise<void> => {
      input.value = query;
      input.dispatchEvent(
        new (document.defaultView as unknown as { Event: typeof Event }).Event(
          "input",
          { bubbles: true }
        )
      );
      await tick();
    };
    await type("listMenu");
    expect(scenarioRows(document)).toEqual(["Read the menu"]);
    expect(text(document)).toContain(
      "Matches listMenu in When I read the menu"
    );
    await type("table 3");
    expect(text(document)).toContain("No flagged scenario matches");
    await press(document, "Search all 32 scenarios");
    expect(scenarioRows(document)).toEqual(["Book table 3", "Book table 30"]);
    await type("");
    expect(scenarioRows(document)).toHaveLength(12);
    await press(document, "Show 12 more · 20 left");
    expect(scenarioRows(document)).toHaveLength(24);
  });

  it("says which bound stopped it, and shows no second card for that bound", async () => {
    const base = cafeLoad();
    const {
      passed: _passed,
      measured: _measured,
      ...bound
    } = must(base.thresholds[2]);
    const document = await open(
      cafeLoad({ stopped: true, stoppedBy: { ...bound, failingMs: 30_000 } })
    );
    // The run exits non-zero for it: red, and Failed (D-218).
    expect(section(document, "Load verdict")?.textContent).toContain(
      "Failed"
    );
    expect(section(document, "Stopped by stopOnFail")?.textContent).toContain(
      "1.55 s at the stop, failing for 30 s"
    );
    expect(section(document, "Threshold failed")).toBeUndefined();
  });

  it("names the worker that ended early, and what it said (D-214)", async () => {
    const document = await open(
      cafeLoad({
        workers: 2,
        stopped: true,
        stoppedBy: {
          worker: 2,
          error:
            "AM3608: Worker 2 of the load ended before its share was done (exit code 3).",
        },
      })
    );
    expect(section(document, "Load verdict")?.textContent).toContain(
      "Worker 2 ended before its share was done"
    );
    const card =
      section(document, "Stopped: a worker ended")?.textContent ?? "";
    expect(card).toContain("Worker 2 of 2 ended before its share was done");
    expect(card).toContain("(exit code 3)");
    expect(section(document, "Stopped by stopOnFail")).toBeUndefined();
  });

  it("says in red what failed to tear down, in the terminal's words, and that the figures are whole (PF15)", async () => {
    const document = await open(
      cafeLoad({
        workers: 2,
        teardownFailures: [
          { kind: "fixture", name: "session", scope: "vu", error: 'cleanup "sign out" failed: Received: 500', count: 200 },
          { kind: "hook", name: "AfterAll", hook: "afterAll", error: "the till is stuck", count: 2, smokePass: true },
          { kind: "fixture", name: "oven", scope: "run", error: "too hot", count: 0, smokePass: true },
          { kind: "worker", worker: 2, error: "AM3608: Worker 2 of the load ended while it tore down.", count: 1 },
        ],
      })
    );
    const card = section(document, "Teardown failed");
    expect(card?.textContent).toContain('Teardown failed · fixture "session" (vu) · 200 users · the figures are complete');
    expect(card?.textContent).toContain('cleanup "sign out" failed: Received: 500');
    expect(card?.textContent).toContain('Teardown failed · hook "AfterAll" · 2 workers · and the smoke pass · the figures are complete');
    expect(card?.textContent).toContain('Teardown failed · fixture "oven" (run) · the smoke pass only · the figures are complete');
    expect(card?.textContent).toContain("Teardown failed · worker 2 · the figures are complete");
    expect(card?.textContent).toContain("ended while it tore down");
    // A worker that ended as it tore down did not stop the load.
    expect(section(document, "Stopped: a worker ended")).toBeUndefined();
    expect(card?.textContent).toContain("the till is stuck");
    expect(card?.querySelector("h2")?.className).toContain("t-failed");
  });

  it("does not call the figures complete beside a worker that was lost with its share", async () => {
    const document = await open(
      cafeLoad({
        workers: 2,
        stopped: true,
        stoppedBy: { worker: 2, error: "AM3608: Worker 2 of the load ended before its share was done (exit code 3)." },
        teardownFailures: [{ kind: "hook", name: "AfterAll", hook: "afterAll", error: "the till is stuck", count: 1 }],
      })
    );
    const card = section(document, "Teardown failed");
    expect(card?.textContent).toContain('Teardown failed · hook "AfterAll" · 1 worker');
    expect(card?.textContent).not.toContain("complete");
  });

  it("shows no tear-down card when every tear-down passed", async () => {
    const document = await open(cafeLoad());
    expect(section(document, "Teardown failed")).toBeUndefined();
  });

  it("marks every bound declared with stopOnFail, and which one stopped the load", async () => {
    const base = cafeLoad();
    const thresholds = base.thresholds.map((outcome, at) =>
      at === 0 || at === 2 ? { ...outcome, stopOnFail: true as const } : outcome
    );
    const {
      passed: _passed,
      measured: _measured,
      stopOnFail: _stop,
      ...bound
    } = must(thresholds[2]);
    const document = await open(
      cafeLoad({
        thresholds,
        stopped: true,
        stoppedBy: { ...bound, failingMs: 30_000 },
      })
    );
    // The table is in Run details now (Q-213).
    await press(document, "Run details");
    await press(document, "All thresholds");
    const flags = all(document, ".ld-flag")
      .map((flag) => flag.textContent ?? "")
      .filter((words) => words.startsWith("stopOnFail"));
    // The table lists the failed bounds first.
    expect([...flags].sort()).toEqual([
      "stopOnFail",
      "stopOnFail: stopped the load",
    ]);
  });

  it("draws the stop on the planned time, when the model says one", async () => {
    const base = cafeLoad();
    const {
      passed: _passed,
      measured: _measured,
      ...bound
    } = must(base.thresholds[2]);
    const document = await open(
      cafeLoad({
        groups: [groupOf({ kind: "closed", vus: 5, durationMs: 300_000 })],
        wallMs: 138_000,
        stopped: true,
        stoppedBy: { ...bound, failingMs: 30_000 },
      })
    );
    expect(section(document, "Stopped by stopOnFail")?.textContent).toContain(
      "failing from 1m 48sstopped 2m 18splanned 5m"
    );
  });
});

describe("two scenarios of one name, and the group or module picker (D-217)", () => {
  const HERE = "src/groups/cafe/counter/.features/order.feature";
  const THERE = "src/groups/cafe/terrace/.features/order.feature";
  /** "Order a coffee" in two features: the counter's, as the café load has it, and the terrace's, which errs. */
  const twins = (): LoadSummaryRecord => {
    const record = cafeLoad();
    const coffee = must(record.scenarios.find((entry) => entry.scenario === "Order a coffee"));
    return {
      ...record,
      scenarios: [
        ...record.scenarios.map((entry) => ({ ...entry, uri: entry === coffee ? HERE : THERE })),
        { ...coffee, uri: THERE, errors: 7 },
      ],
      steps: [
        ...record.steps.map((step) => ({ ...step, uri: step.scenario === "Order a coffee" ? HERE : THERE })),
        ...record.steps
          .filter((step) => step.scenario === "Order a coffee")
          .map((step) => ({ ...step, uri: THERE, text: `${step.text} on the terrace` })),
      ],
    };
  };
  const PROJECT = {
    nodes: [
      { id: "root", kind: "root" as const, name: "root" },
      { id: "cafe", kind: "group" as const, name: "cafe", title: "Café", parent: "root" },
      { id: "cafe/counter", kind: "module" as const, name: "counter", title: "Counter", parent: "cafe" },
      { id: "cafe/terrace", kind: "module" as const, name: "terrace", title: "Terrace", parent: "cafe" },
    ],
    features: [
      { uri: HERE, node: "cafe/counter" },
      { uri: THERE, node: "cafe/terrace" },
    ],
  };
  const rows = (document: ReportDocument) =>
    all(document, ".ld-scenario").map((row) => [
      row.querySelector(".ld-name > span:first-child")?.textContent ?? "",
      row.querySelector(".ld-uri")?.textContent ?? "",
    ]);

  it("leads with the twin a scenario threshold resolved to, by the file the record keeps (AM3609)", async () => {
    const record = twins();
    const thresholds = record.thresholds.map((outcome) =>
      outcome.target === "scenario" ? { ...outcome, uri: THERE, measured: 2900, passed: false } : outcome
    );
    const resolved = { ...record, thresholds };
    expect(gateOf(resolved).failed.map((row) => row.place)).toContainEqual({ scenario: `${THERE}#Order a coffee` });
    const document = await open(resolved);
    await press(document, /^Scenarios/);
    // The terrace's row carries the failed chip, the counter's does not.
    const chips = all(document, ".ld-scenario").map((row) => [
      row.querySelector(".ld-uri")?.textContent ?? "",
      [...row.querySelectorAll(".chip")].map((chip) => chip.textContent).join(" "),
    ]);
    expect(chips).toContainEqual([THERE, expect.stringContaining("Failed · scenario p95")]);
    expect(chips.find(([uri]) => uri === HERE)?.[1]).not.toContain("Failed · scenario p95");
  });

  it("lists both, each with its file, and opens only the one pressed, with its own steps", async () => {
    const document = await open(twins());
    await press(document, /^Scenarios/);
    await press(document, /^All · /);
    expect(rows(document).filter(([name]) => name === "Order a coffee").map(([, uri]) => uri).sort()).toEqual([HERE, THERE]);
    expect(rows(document).find(([name]) => name === "Read the menu")?.[1]).toBe("");
    all(document, ".ld-scenario").find((row) => row.textContent?.includes(THERE))?.click();
    await tick();
    expect(all(document, ".ld-scenario[aria-expanded=true]")).toHaveLength(1);
    expect(text(document)).toContain("on the terrace");
  });

  it("offers no picker when the report has no groups", async () => {
    const document = await open(twins());
    await press(document, /^Scenarios/);
    expect(document.getElementById("ld-nodepick")).toBeNull();
  });

  it("narrows the list to a group or module, and lifts it with Any", async () => {
    const document = await openReport(dir, "load-groups", "#/x/load", loadOnlyEnvelopes(twins()), { project: PROJECT }, scheduled());
    await press(document, /^Scenarios/);
    await press(document, /^All · /);
    expect(rows(document)).toHaveLength(3);
    must(document.getElementById("ld-nodepick") as unknown as HTMLElement | null).click();
    await tick();
    const option = (value: string) =>
      must(
        [...document.querySelectorAll("#ld-nodepick-list [role=option]")].find(
          (each) => each.getAttribute("data-value") === value
        ) as unknown as HTMLElement | undefined
      );
    option("cafe/terrace").click();
    await tick();
    // Worst first: the terrace's coffee errs.
    expect(rows(document)).toEqual([
      ["Order a coffee", THERE],
      ["Read the menu", ""],
    ]);
    expect(text(document)).toContain("in Terrace");
    must(document.getElementById("ld-nodepick") as unknown as HTMLElement | null).click();
    await tick();
    option("").click();
    await tick();
    expect(rows(document)).toHaveLength(3);
  });
});

describe("scenario rows (D-218 L5)", () => {
  it("say under p95 whether the scenario's own bound held, and carry chips without names", async () => {
    const document = await open();
    await press(document, /^Scenarios/);
    const coffee = must(all(document, ".ld-scenario").find((row) => row.textContent?.includes("Order a coffee")));
    expect(coffee.querySelector(".ld-p95")?.textContent).toBe("2.02 sheld < 2.5s");
    expect(coffee.querySelector(".ld-clamp")?.getAttribute("title")).toBe("Order a coffee");
    const chips = [...coffee.querySelectorAll(".chip")].map((chip) => chip.textContent);
    expect(chips).toEqual(["Failed · step p95 1.55 s", "Outside requests · 1 step"]);
    const over = cafeLoad({
      thresholds: cafeLoad().thresholds.map((outcome) =>
        outcome.target === "scenario" ? { ...outcome, passed: false, measured: 2600 } : outcome
      ),
    });
    const failing = await open(over);
    await press(failing, /^Scenarios/);
    const row = must(all(failing, ".ld-scenario").find((each) => each.textContent?.includes("Order a coffee")));
    expect(row.querySelector(".ld-p95 .t-failed")?.textContent).toBe("over < 2.5s");
    expect(row.querySelectorAll(".chip:not(.more)").length).toBeLessThanOrEqual(3);
  });
});

describe("one disclosure idiom (D-218 L6)", () => {
  it("opens a step's operations and distribution the same way, with rows or a table inside the operations", async () => {
    const base = cafeLoad();
    const espresso = must(base.steps[0]);
    const record = cafeLoad({
      steps: [
        { ...espresso, operations: [...espresso.operations, { key: "printReceipt", count: 100, totalMs: 1_000 }] },
        ...base.steps.slice(1),
      ],
    });
    const document = await open(record);
    await openScenario(document, "Order a coffee");
    const step = must(all(document, ".step").find((each) => each.textContent?.includes("I order an espresso")));
    const titles = [...step.querySelectorAll(".ld-step-disc > .disc-btn .disc-title")].map((title) => title.textContent);
    expect(titles).toEqual(["Operations", "Distribution"]);
    expect(step.querySelector(".seg")).toBeNull();
    must(step.querySelector<HTMLElement>(".ld-step-disc > .disc-btn")).click();
    await tick();
    const seg = [...step.querySelectorAll<HTMLElement>(".seg button")];
    expect(seg.map((button) => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([
      ["Rows", "true"],
      ["Table", "false"],
    ]);
    expect(step.querySelectorAll(".ld-op")).toHaveLength(3);
    must(seg[1]).click();
    await tick();
    expect(step.querySelector(".ld-op")).toBeNull();
    expect(step.querySelector("table")?.textContent).toContain("printReceipt");
  });

  it("adds up its table to the step's mean, the operations the record folds a row of their own", async () => {
    const base = cafeLoad();
    const espresso = must(base.steps[0]);
    const calls = [...espresso.operations, { key: "printReceipt", count: 100, totalMs: 1_000 }];
    const sums = async (folded?: { operations: number; count: number; totalMs: number }) => {
      const record = cafeLoad({
        steps: [{ ...espresso, operations: calls, ...(folded ? { otherOperations: folded } : {}) }, ...base.steps.slice(1)],
      });
      const document = await open(record);
      await openScenario(document, "Order a coffee");
      const step = must(all(document, ".step").find((each) => each.textContent?.includes("I order an espresso")));
      must(step.querySelector<HTMLElement>(".ld-step-disc > .disc-btn")).click();
      await tick();
      must([...step.querySelectorAll<HTMLElement>(".seg button")][1]).click();
      await tick();
      const table = must(step.querySelector("table"));
      const rows = [...table.querySelectorAll("tbody tr, tfoot tr")].map((row) => ({
        name: row.querySelector("th")?.textContent ?? "",
        ms: Number((row.querySelector("td")?.textContent ?? "").replace(/[^0-9.]/g, "")),
        calls: row.querySelectorAll("td")[1]?.textContent ?? "",
      }));
      return rows;
    };
    const mean = Math.round(espresso.meanMs);
    const plain = await sums();
    expect(plain.map((row) => row.name)).not.toContain("3 other operations");
    expect(Math.abs(plain.reduce((sum, row) => sum + row.ms, 0) - mean)).toBeLessThanOrEqual(plain.length);
    const withFolded = await sums({ operations: 3, count: 250, totalMs: 1_000 });
    expect(withFolded.find((row) => row.name === "3 other operations")).toMatchObject({ ms: 10, calls: "250" });
    expect(Math.abs(withFolded.reduce((sum, row) => sum + row.ms, 0) - mean)).toBeLessThanOrEqual(withFolded.length);
  });
});

describe("a set-up step (perf: \"setup\")", () => {
  /** The espresso step as a set-up step whose iterations failed four times, with or without a bound on its errors. */
  const failingSetUp = (bound: boolean): LoadSummaryRecord => {
    const base = cafeLoad();
    const espresso = must(base.steps[0]);
    return cafeLoad({
      steps: [{ ...espresso, setUp: true, errors: 4 }, ...base.steps.slice(1)],
      thresholds: [
        ...base.thresholds,
        ...(bound
          ? [
              {
                target: "step" as const,
                name: espresso.definition as string,
                metric: "errors",
                bound: "< 1",
                comparison: "<" as const,
                figure: 1,
                measured: 4,
                passed: false,
              },
            ]
          : []),
      ],
    });
  };
  const espressoStep = async (record: LoadSummaryRecord): Promise<HTMLElement> => {
    const document = await open(record);
    await openScenario(document, "Order a coffee");
    return must(all(document, ".step").find((each) => each.textContent?.includes("I order an espresso")));
  };

  it("reads failed, with its errors, when it failed its bound: it is left out of timing only", async () => {
    const step = await espressoStep(failingSetUp(true));
    expect(step.getAttribute("aria-label")).toBe("Failed threshold: When I order an espresso");
    expect(step.className).toContain("st-failed");
    const chips = [...step.querySelectorAll(".chip")].map((chip) => chip.textContent);
    expect(chips).toEqual(expect.arrayContaining([expect.stringMatching(/^Failed · step errors/u), "Errors · 4"]));
    // Still untimed: no wall time, no operations, no distribution.
    expect(step.textContent).toContain("set-up · untimed");
    expect(step.textContent).not.toContain("The step's wall time");
    expect(step.querySelector(".ld-step-disc")).toBeNull();
  });

  it("is flagged with its errors as any step is, and passed only when nothing failed in it", async () => {
    const step = await espressoStep(failingSetUp(false));
    expect(step.getAttribute("aria-label")).toBe("Flagged: When I order an espresso");
    expect([...step.querySelectorAll(".chip")].map((chip) => chip.textContent)).toContain("Errors · 4");
    const clean = await espressoStep(cafeLoad({ steps: cafeLoad().steps.map((each, at) => (at === 0 ? { ...each, setUp: true } : each)) }));
    expect(clean.getAttribute("aria-label")).toBe("Passed: When I order an espresso");
  });
});

describe("empty sections (D-218 L4)", () => {
  it("draws no Scenarios or Errors section when the load holds none", async () => {
    const document = await open(cafeLoad({ iterations: 0, scenarios: [], steps: [], operations: [], errors: {}, thresholds: [] }));
    expect(section(document, "Scenarios")).toBeUndefined();
    expect(section(document, "Errors")).toBeUndefined();
    expect(section(document, "Run details")).toBeDefined();
    expect(text(document)).not.toContain("None");
  });

  it("draws no Errors section when nothing failed", async () => {
    const document = await open(cafeLoad({ errors: {} }));
    expect(section(document, "Errors")).toBeUndefined();
    expect(section(document, "Scenarios")).toBeDefined();
  });
});

describe("a disclosure's summary (DL27)", () => {
  it("carries its whole text as its title, so a clamped summary hides nothing", async () => {
    const document = await open();
    const summary = must(section(document, "Scenarios")?.querySelector(".disc-sum"));
    expect(summary.getAttribute("title")).toBe(summary.textContent);
    expect(summary.getAttribute("title")).toContain("4 operations");
  });
});

describe("a request threshold's row", () => {
  const failingRequest = (record: LoadSummaryRecord): LoadSummaryRecord => ({
    ...record,
    thresholds: record.thresholds.map((outcome) =>
      outcome.target === "operation" ? { ...outcome, measured: 480, passed: false } : outcome
    ),
  });
  const requestRow = (document: ReportDocument): HTMLElement =>
    must(
      all(document, ".gate-line .lg-row").find((row) => row.querySelector(".chip")?.textContent?.startsWith("Failed · request"))
    );

  it("opens the step that calls it, when one does", async () => {
    const document = await open(failingRequest(cafeLoad()));
    expect(requestRow(document).querySelector(".row-action")?.textContent).toBe("Open the step");
  });

  it("says how many steps call it, and lists them to pick from, when several do", async () => {
    const base = cafeLoad();
    const espresso = must(base.steps[0]);
    const document = await open(
      failingRequest(
        cafeLoad({
          steps: [
            { ...espresso, operations: [...espresso.operations, { key: "getOrder", count: 100, totalMs: 2_000 }] },
            ...base.steps.slice(1),
          ],
        })
      )
    );
    const action = must(requestRow(document).querySelector<HTMLElement>(".row-action"));
    expect(action.textContent).toBe("Called by 2 steps");
    expect(action.getAttribute("aria-expanded")).toBe("false");
    action.click();
    await tick();
    const callers = [...requestRow(document).querySelectorAll(".row-callers li")].map((item) => item.textContent);
    expect(callers).toEqual([
      "When I order an espresso in Order a coffee",
      "Then the order is ready within 3 minutes in Order a coffee",
    ]);
    must(requestRow(document).querySelector<HTMLElement>(".row-callers button")).click();
    await tick();
    expect(text(document)).toContain("The step's wall time, mean");
  });
});

describe("a load with groups (PF52)", () => {
  const grouped = (): LoadSummaryRecord => {
    const base = cafeLoad({
      thresholds: [
        { target: "scenario", name: "Order a coffee", metric: "p99", bound: "< 1.8s", comparison: "<", figure: 1800, measured: 2090, passed: false },
        { target: "scenario", name: "Read the menu", metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, measured: 114, passed: true },
      ],
    });
    const [order, menu] = base.scenarios;
    const feed = { kind: "open" as const, maxVus: 50, stages: [{ durationMs: 60_000, from: 20, to: 20 }] };
    return {
      ...base,
      scenarios: [
        { ...must(order), group: "feed", share: 1 },
        { ...must(menu), group: "search", share: 1 },
      ],
      groups: [
        groupOf(feed, { name: "feed", scenarios: ["Order a coffee"], iterations: 100 }),
        groupOf({ kind: "closed", vus: 5, durationMs: 60_000 }, { name: "search", scenarios: ["Read the menu"], iterations: 100 }),
      ],
    };
  };
  const groupButtons = (document: ReportDocument): HTMLElement[] => all(document, '.seg[aria-label="Which group"] button');
  const pressGroup = async (document: ReportDocument, name: string): Promise<void> => {
    groupButtons(document)
      .find((button) => button.textContent === name)
      ?.click();
    await tick();
  };

  it("filters the scenarios to a group, or shows all of them", async () => {
    const document = await open(grouped());
    await press(document, /^Scenarios/);
    await press(document, /^All · 2/);
    expect(groupButtons(document).map((button) => button.textContent)).toEqual(["All", "feed", "search"]);
    expect(scenarioRows(document)).toHaveLength(2);
    await pressGroup(document, "search");
    expect(scenarioRows(document)).toEqual(["Read the menu"]);
    expect(groupButtons(document).map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
    await pressGroup(document, "feed");
    expect(scenarioRows(document)).toEqual(["Order a coffee"]);
    await pressGroup(document, "All");
    expect(scenarioRows(document)).toHaveLength(2);
  });

  it("says a group has nothing flagged, and lifts the narrowing to what needs attention", async () => {
    const record = grouped();
    const document = await open({ ...record, scenarios: record.scenarios.map((each) => ({ ...each, errors: 0 })) });
    await press(document, /^Scenarios/);
    await pressGroup(document, "search");
    expect(scenarioRows(document)).toEqual([]);
    expect(section(document, "Scenarios")?.textContent).toContain("No flagged scenario in search.");
    await press(document, "Show all scenarios");
    expect(scenarioRows(document)).toEqual(["Read the menu"]);
  });

  it("opens a place its evidence names whatever group the list was narrowed to", async () => {
    const document = await open(grouped());
    await press(document, /^Scenarios/);
    await press(document, /^All · 2/);
    await pressGroup(document, "search");
    await press(document, "Open the scenario");
    expect(scenarioRows(document)).toHaveLength(2);
  });

  it("brings the scenario into view when its evidence opens a scenario, not a step", async () => {
    const document = await open(grouped());
    await press(document, /^Scenarios/);
    // linkedom has no layout: what the page asks to scroll to is recorded, as a real browser would scroll it.
    const asked: string[] = [];
    const byId = document.getElementById.bind(document);
    document.getElementById = (id: string) => {
      asked.push(id);
      return byId(id);
    };
    await press(document, "Open the scenario");
    await tick();
    // The row the jump opened, the scenario the failed bound names.
    const target = byId(must(asked.at(-1)));
    expect(target?.querySelector(".ld-scenario")?.getAttribute("aria-expanded")).toBe("true");
    expect(target?.querySelector(".ld-scenario")?.textContent).toContain("Order a coffee");
  });

  it("names the group in a scenario threshold's path", () => {
    const gate = gateOf(grouped());
    expect(gate.failed.map((row) => row.path)).toEqual(["Scenario in feed · from when the iteration was due"]);
    expect(gate.held.map((row) => row.path)).toEqual(["Scenario in search · from when the iteration was due"]);
  });

  it("offers no switch, and names no group, for one group or none", async () => {
    const record = grouped();
    const one = { ...record, groups: [must(record.groups?.[0])] };
    expect(gateOf(one).failed[0]?.path).toBe("Scenario · from when the iteration was due");
    for (const each of [one, cafeLoad()]) {
      const document = await open(each);
      await press(document, /^Scenarios/);
      expect(groupButtons(document)).toEqual([]);
    }
  });
});

describe("a load's run details and planned end, by its groups (D-220)", () => {
  /** The "Run details" rows, as name and value. */
  const details = async (record: LoadSummaryRecord): Promise<{ document: ReportDocument; rows: [string, string][] }> => {
    const document = await open(record);
    await press(document, "Run details");
    const rows = all(document, ".ld-details > div").map(
      (row): [string, string] => [row.querySelector("dt")?.textContent ?? "", row.querySelector("dd")?.textContent ?? ""]
    );
    return { document, rows };
  };
  const captions = (document: ReportDocument): string[] => all(document, "caption").map((caption) => caption.textContent ?? "");
  const ramp = {
    kind: "open" as const,
    maxVus: 50,
    stages: [
      { durationMs: 60_000, from: 0, to: 200 },
      { durationMs: 240_000, from: 200, to: 200 },
    ],
  };
  const two = (): LoadSummaryRecord => {
    const base = cafeLoad();
    const [order, menu] = base.scenarios;
    return {
      ...base,
      wallMs: 360_000,
      scenarios: [
        { ...must(order), group: "feed", share: 1 },
        { ...must(menu), group: "search", share: 1 },
      ],
      groups: [
        groupOf(ramp, { name: "feed", startAtMs: 60_000, warmUpMs: 15_000, startMs: 75_000, endMs: 375_000 }),
        groupOf({ kind: "closed", vus: 20, durationMs: 360_000 }, { name: "search", endMs: 360_000 }),
      ],
    };
  };

  it("reads a load with one group as it always has", async () => {
    const { rows } = await details(cafeLoad());
    expect(rows.slice(0, 7)).toEqual([
      ["Environment", "load"],
      ["Targets", "http://127.0.0.1:4000"],
      ["Seed", "1"],
      ["Model", "closed model, 5 VUs, 200 iterations each"],
      ["Warm-up", "None"],
      ["Measured", "1m"],
      ["Iterations", "200"],
    ]);
    const warmed = await details(cafeLoad({ groups: [groupOf({ kind: "closed", vus: 5, iterations: 200 }, { warmUpMs: 15_000 })] }));
    expect(warmed.rows).toContainEqual(["Warm-up", "15 s, not measured"]);
  });

  it("gives a row a group, and each open group's arrival stages", async () => {
    const { document, rows } = await details(two());
    expect(rows.filter(([name]) => name === "Group" || name === "Model" || name === "Warm-up")).toEqual([
      ["Group", "feed · open, up to 200 a second · starts 1:00 · measured from 1:15 · for 5m"],
      ["Group", "search · closed, 20 users · starts 0:00 · for 6m"],
    ]);
    expect(captions(document)).toEqual(["Arrival stages: feed, up to 50 users"]);
    expect(section(document, "Run details")?.textContent).toContain("2 groups · load · seed 1");
  });

  it("says a steady rate, iterations and pacing in a group's row", async () => {
    const record = two();
    const { rows } = await details({
      ...record,
      groups: [
        groupOf({ kind: "open", maxVus: 1, stages: [{ durationMs: 90_000, from: 200, to: 200 }] }, { name: "feed" }),
        groupOf({ kind: "closed", vus: 1, iterations: 50, pacingMs: 2000 }, { name: "search", startAtMs: 30_000 }),
      ],
    });
    expect(rows.filter(([name]) => name === "Group").map(([, value]) => value)).toEqual([
      "feed · open, 200 a second · starts 0:00 · for 1m 30s",
      "search · closed, 1 user, 2 s pacing · starts 0:30 · 50 iterations each",
    ]);
  });

  it("draws a stop on the load's planned end, the latest group's, never past it", async () => {
    const base = cafeLoad();
    const { passed: _passed, measured: _measured, ...bound } = must(base.thresholds[2]);
    const document = await open({
      ...two(),
      groups: [
        groupOf(ramp, { name: "feed" }),
        groupOf({ kind: "closed", vus: 20, durationMs: 360_000 }, { name: "search" }),
      ],
      wallMs: 330_000,
      stopped: true,
      stoppedBy: { ...bound, failingMs: 30_000 },
    });
    const card = section(document, "Stopped by stopOnFail")?.textContent ?? "";
    expect(card).toContain("5m 30s of the 6m planned");
    expect(card).toContain("planned 6m");
    expect(text(document)).toContain("at 5m 30s of 6m");
    expect(text(document)).not.toContain("of 5m");
  });
});

describe("a load the duration limit stopped (PF36)", () => {
  const limited = (): LoadSummaryRecord =>
    cafeLoad({ stopped: true, stoppedBy: { limit: "duration", durationMs: 900_000 }, wallMs: 885_000, thresholds: [] });

  it("is a stop, red, that says the limit and the iterations that ran of those planned", async () => {
    // Five users, two hundred iterations each: a thousand planned.
    expect(verdictOf({ ...limited(), iterations: 412 })).toMatchObject({
      tone: "fail",
      label: "Failed",
      headline: "Stopped at the 15m limit · 412 of 1,000 iterations",
    });
    const document = await open(limited());
    expect(text(document)).toContain("Stopped at the 15m limit · 200 of 1,000 iterations");
    const card = section(document, "Stopped at the duration limit")?.textContent ?? "";
    expect(card).toContain("perf.limits.duration");
    expect(card).toContain("covers what ran: 14m 45s, 200 iterations.");
    expect(section(document, "Stopped by stopOnFail")).toBeUndefined();
    await press(document, "Run details");
    expect(section(document, "Run details")?.textContent).toContain("StoppedYes, at the duration limit");
  });

  it("says only the iterations that ran when not every group planned a count", () => {
    const counted = groupOf({ kind: "closed", vus: 2, iterations: 500 }, { name: "search" });
    const open = groupOf({ kind: "open", maxVus: 5, stages: [{ durationMs: 60_000, from: 10, to: 10 }] }, { name: "feed" });
    const timed = groupOf({ kind: "closed", vus: 2, durationMs: 60_000 }, { name: "browse" });
    for (const other of [open, timed]) {
      expect(verdictOf({ ...limited(), groups: [counted, other], iterations: 412 }).headline).toBe(
        "Stopped at the 15m limit · 412 iterations"
      );
    }
    // Every group counting: what they plan together.
    const both = { ...limited(), groups: [counted, { ...counted, name: "orders" }], iterations: 1 };
    expect(verdictOf(both).headline).toBe("Stopped at the 15m limit · 1 of 2,000 iterations");
  });
});

describe("a load with periods (D-220)", () => {
  /** The labels of the page's cards, in order. */
  const cards = (document: ReportDocument): string[] =>
    all(document, ".ov.ld > section").map((card) => card.getAttribute("aria-label") ?? "");
  const rowsOf = (document: ReportDocument): HTMLElement[] =>
    all(document, 'section[aria-label="Periods"] li.lg-row');
  const cellsOf = (row: HTMLElement): (string | null | undefined)[] =>
    [".row-name", ".row-path", ".row-figures"].map((each) => row.querySelector(each)?.textContent);

  it("draws the Periods card after the verdict and the lead, the failed row first, then the worst change", async () => {
    const document = await open(cafeWithPeriods());
    expect(cards(document).slice(0, 4)).toEqual(["Load verdict", "Threshold failed", "Periods", "Scenarios"]);
    expect(section(document, "Periods")?.textContent).toContain(
      "Café alone 0:00-1:00 (baseline) · Under the feed 1:30-6:00"
    );
    expect(rowsOf(document).map((row) => row.querySelector(".row-name")?.textContent)).toEqual([
      "createOrder",
      "listMenu",
      "Order a coffee",
      "Read the menu",
    ]);
    expect(cellsOf(must(rowsOf(document)[1]))).toEqual([
      "listMenu",
      "Request · Café alone → Under the feed",
      "p95 120 ms → 480 ms (×4.0)",
    ]);
    // Four times as slow is data; only the row past a period's bound is red.
    expect(rowsOf(document).map((row) => row.querySelector(".t-failed") !== null)).toEqual([true, false, false, false]);
    expect(rowsOf(document)[0]?.querySelector(".chip.fail")?.textContent).toBe("Failed · request p95 240 ms");
    // The verdict's sentence keeps its fixed form, and the gate row says the period.
    expect(section(document, "Load verdict")?.textContent).toContain("1 of 3 thresholds failed: a request's p95.");
    expect(section(document, "Load verdict")?.textContent).toContain(`Request · in Under the feed`);
  });

  it("shows five rows, then the rest behind a fold", async () => {
    const operations = ["a", "b", "c", "d", "e", "f", "g"];
    const figures = (slower: number) => Object.fromEntries(operations.map((key, at) => [key, 100 + at * slower]));
    const document = await open(
      cafeWithPeriods({
        periods: [
          periodOf(ALONE, 0, 60_000, { baseline: true, operations: figures(0) }),
          periodOf(UNDER, 90_000, 360_000, { operations: figures(10) }),
        ],
        thresholds: [],
      })
    );
    expect(rowsOf(document)).toHaveLength(5);
    expect(rowsOf(document)[0]?.querySelector(".row-name")?.textContent).toBe("g");
    await press(document, "2 more compared");
    expect(rowsOf(document)).toHaveLength(7);
  });

  it("sets each period side by side when none is the baseline, and lists the other comparisons under a row", async () => {
    const side = await open(
      cafeWithPeriods({
        periods: [
          periodOf(ALONE, 0, 60_000, { operations: { listMenu: 120 } }),
          periodOf(UNDER, 90_000, 360_000, { operations: { listMenu: 480 } }),
        ],
        thresholds: [],
      })
    );
    expect(cellsOf(must(rowsOf(side)[0]))).toEqual(["listMenu", "Request", "Café alone p95 120 ms · Under the feed p95 480 ms"]);
    const three = await open(
      cafeWithPeriods({
        periods: [
          periodOf(ALONE, 0, 60_000, { baseline: true, operations: { listMenu: 100 } }),
          periodOf("Lunch", 60_000, 90_000, { operations: { listMenu: 150 } }),
          periodOf(UNDER, 90_000, 360_000, { operations: { listMenu: 400 } }),
        ],
        thresholds: [],
      })
    );
    expect(rowsOf(three)[0]?.querySelector(".row-more")?.textContent).toBe("Café alone → Lunch · p95 100 ms → 150 ms (×1.5)");
  });

  it("draws no Periods card without periods", async () => {
    expect(section(await open(), "Periods")).toBeUndefined();
  });

  it("says the period of the bound that stopped the load, and in the table of thresholds", async () => {
    const document = await open(
      cafeWithPeriods({
        stopped: true,
        stoppedBy: { target: "operation", name: "createOrder", metric: "p95", bound: "< 230ms", comparison: "<", figure: 230, period: UNDER, failingMs: 1000 },
      })
    );
    expect(section(document, "Stopped by stopOnFail")?.textContent).toContain("createOrder p95 < 230ms in Under the feed");
    await press(document, "Run details");
    await press(document, "All thresholds");
    const targets = all(document, 'section[aria-label="Run details"] tbody td:nth-child(2)').map((cell) => cell.textContent);
    expect(targets).toContain("operationthe request, as the client timed it · in Under the feed");
  });
});

describe("the load over time (D-220 PF58)", () => {
  const overTime = async (record = cafeOverTime()) => {
    const document = await open(record);
    return { document, card: must(section(document, "Over time")) };
  };
  const within = (card: HTMLElement, selector: string): HTMLElement[] =>
    [...card.querySelectorAll(selector)] as unknown as HTMLElement[];
  const classes = (element: Element): string[] => (element.getAttribute("class") ?? "").split(" ");

  it("sits after the lead card and the periods, open for two groups or a period", async () => {
    const { document, card } = await overTime();
    const labels = all(document, "section[aria-label]").map((each) => each.getAttribute("aria-label"));
    expect(labels.indexOf("Over time")).toBe(labels.indexOf("Periods") + 1);
    expect(labels.indexOf("Over time")).toBeLessThan(labels.indexOf("Scenarios"));
    expect(card.querySelector(".disc-btn")?.getAttribute("aria-expanded")).toBe("true");
    expect(within(card, ".ld-time svg")).toHaveLength(1);
  });

  it("is closed for a load of one group without periods, and absent without a series", async () => {
    const base = cafeLoad();
    const single = cafeLoad({
      groups: [must(base.groups[0])],
      series: {
        windowMs: 1000,
        groupFields: FIELDS,
        thresholdScenarios: [null, 0, null, null],
        points: [0, 1].map((at) => ({
          t: at * 1000,
          groups: [[4, 4, 0, 0, 5]],
          p95: { thresholds: [null, 50, 60], scenarios: [40, 20] },
        })),
      },
    });
    const { card, document } = await overTime(single);
    expect(card.querySelector(".disc-btn")?.getAttribute("aria-expanded")).toBe("false");
    expect(within(card, ".ld-time svg")).toHaveLength(0);
    await press(document, /^Over time/);
    expect(within(card, ".ld-time svg")).toHaveLength(1);
    expect(section(await open(), "Over time")).toBeUndefined();
  });

  it("draws two panels, each with one scale of its own on the left: never two on one", async () => {
    const { card } = await overTime();
    const panels = within(card, "g.ld-panel");
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(within(panel, "g.ld-yaxis")).toHaveLength(1);
      // Every figure of the scale is left of the plot.
      const places = within(panel, "g.ld-yaxis text").map((text) => Number(text.getAttribute("x")));
      expect(new Set(places).size).toBe(1);
      expect(places[0]).toBeLessThan(46);
    }
  });

  it("draws a line per group with its planned rate, and a line per gated target", async () => {
    const { card } = await overTime();
    const [rate, p95] = within(card, "g.ld-panel");
    expect(within(must(rate), "path.ld-line")).toHaveLength(2);
    expect(within(must(rate), "path.ld-planned")).toHaveLength(1);
    expect(within(must(rate), "text.ld-name-at title").map((each) => each.textContent)).toEqual(["search", "feed"]);
    expect(within(must(p95), "path.ld-line")).toHaveLength(2);
    expect(within(must(p95), "text.ld-name-at title").map((each) => each.textContent)).toEqual([
      "searchMenu",
      "Read the menu",
    ]);
    // No legend: each line is named at its end, in a colour of its own.
    const colours = within(card, "g.ld-panel g[class^='ld-s']").map((each) => classes(each)[0]);
    expect(colours).toEqual(["ld-s1", "ld-s2", "ld-s3", "ld-s4"]);
  });

  it("draws a target measured in one window as a dot, and one measured in two as a line with none", async () => {
    // "Read the menu" is the second scenario: its p95, the fourth threshold's, is in the scenarios' windows.
    const only = (windows: readonly number[]) =>
      cafeOverTime({
        series: cafeSeries((point, at) => ({
          ...point,
          p95: { ...point.p95, scenarios: [point.p95.scenarios[0] ?? null, windows.includes(at) ? 90 : null] },
        })),
      });
    const menuLine = async (windows: readonly number[]): Promise<HTMLElement> => {
      const { card } = await overTime(only(windows));
      const p95 = must(within(card, "g.ld-panel")[1]);
      return must(within(p95, "g[class^='ld-s']").find((line) => line.querySelector("title")?.textContent === "Read the menu"));
    };
    const lone = await menuLine([25]);
    expect(within(lone, "circle.ld-dot")).toHaveLength(1);
    expect(within(lone, "path.ld-line").map((path) => path.getAttribute("d"))).toEqual([expect.stringMatching(/^M[^L]*$/)]);
    for (const windows of [[25, 26], [25, 30]]) {
      // eslint-disable-next-line no-await-in-loop -- one report after the other
      const joined = await menuLine(windows);
      expect(within(joined, "circle.ld-dot")).toHaveLength(0);
      expect(within(joined, "path.ld-line")[0]?.getAttribute("d")).toContain("L");
    }
  });

  it("draws a held bound neutral and a failed one red", async () => {
    const { card } = await overTime();
    const bounds = within(card, "line.ld-bound");
    expect(bounds.map((bound) => classes(bound).includes("failed"))).toHaveLength(3);
    expect(bounds.filter((bound) => classes(bound).includes("failed"))).toHaveLength(1);
    const named = within(card, "text.ld-bound-name.failed title").map((each) => each.textContent);
    expect(named).toEqual(["Read the menu < 80ms"]);
  });

  it("shades each period across both panels and names it, and marks each group's start", async () => {
    const { card } = await overTime();
    for (const panel of within(card, "g.ld-panel")) expect(within(panel, "rect.ld-period")).toHaveLength(2);
    expect(within(card, "text.ld-period-label title").map((each) => each.textContent)).toEqual([
      "Café alone",
      "Under the feed",
    ]);
    expect(within(card, "line.ld-start")).toHaveLength(2);
    expect(within(card, "text.ld-start-name").map((each) => each.textContent)).toEqual(["search", "feed"]);
  });

  it("ticks amber the windows with errors or dropped arrivals, and says what the ticks are", async () => {
    const { card } = await overTime();
    expect(within(card, "rect.ld-tick title").map((each) => each.textContent)).toEqual([
      "3 errors at 0:30",
      "2 dropped at 0:31",
    ]);
    expect(card.textContent).toContain("Amber ticks on the time axis mark windows with errors or dropped arrivals.");
    const quiet = cafeSeries((point) => ({
      ...point,
      groups: point.groups.map(([arrivals = 0, completed = 0, , , users = 0]) => [arrivals, completed, 0, 0, users]),
    }));
    const { card: clean } = await overTime(cafeOverTime({ series: quiet }));
    expect(within(clean, "rect.ld-tick")).toHaveLength(0);
    expect(clean.textContent).not.toContain("Amber ticks");
  });

  it("reads a window at a time from the keyboard: Tab to the chart, arrows, Home and End", async () => {
    const { card } = await overTime();
    const windows = within(card, ".ld-windows span");
    expect(windows).toHaveLength(60);
    expect(windows.filter((each) => each.getAttribute("tabIndex") === "0")).toHaveLength(1);
    const read = (): string => card.querySelector("p.ld-read")?.textContent ?? "";
    let focused: HTMLElement | undefined;
    for (const each of windows) {
      each.focus = () => {
        focused = each;
      };
    }
    const key = async (at: number, name: string): Promise<void> => {
      const view = must(windows[0]).ownerDocument.defaultView as unknown as { Event: typeof Event };
      const event = new view.Event("keydown", { bubbles: true });
      Object.assign(event, { key: name });
      must(windows[at]).dispatchEvent(event);
      await tick();
    };
    await key(19, "ArrowRight");
    expect(read()).toBe(
      "0:20–0:21 · in Under the feed · search 20 users · feed 201/s · searchMenu p95 470 ms · Read the menu p95 90 ms"
    );
    expect(must(windows[20]).getAttribute("aria-label")).toBe(read());
    expect(focused).toBe(windows[20]);
    expect(must(windows[20]).getAttribute("tabIndex")).toBe("0");
    await key(20, "End");
    expect(read()).toContain("0:59–1:00 · search 20 users · feed ended");
    await key(59, "Home");
    expect(read()).toContain("0:00–0:01 · in Café alone · search 20 users · feed not started");
    expect(within(card, "line.ld-cursor")).toHaveLength(1);
  });

  it("says how wide its windows are in Run details, and nothing without a series", async () => {
    const series = cafeSeries();
    const { document } = await overTime(cafeOverTime({ series: { ...series, windowMs: 6000 } }));
    await press(document, /^Run details/);
    expect(section(document, "Run details")?.textContent).toContain("Over time1 point per 6 s");
    const without = await open();
    await press(without, /^Run details/);
    expect(section(without, "Run details")?.textContent).not.toContain("point per");
  });
});

describe("which of a load's processes fell behind (PF25)", () => {
  const bottleneck =
    "The load generator may have been the bottleneck: its event loop was held up by 90 ms (p99) for 5 s, so the latencies include its own queueing; fewer virtual users, or more workers, would measure the target more truly.";
  const lag =
    "The main process fell behind merging the workers' figures (loop delay p99 84 ms); the live line and the stop checks may lag.";
  const behind = { windows: 60, loopDelayP99Ms: 90, overloadedWindows: 5, overloaded: true, cpuMs: 9000 };
  const kept = { ...behind, loopDelayP99Ms: 2, overloadedWindows: 0, overloaded: false };
  const mainProcess = { loopDelayP99Ms: 84, overloadedWindows: 6, overloaded: true };
  const read = async (generator: NonNullable<LoadSummaryRecord["generator"]>) => {
    const document = await open(cafeLoad({ workers: 2, generator }));
    const atFirst = text(document);
    await press(document, "Run details");
    return { document, atFirst };
  };

  it("says the main process's lag as an amber note in Run details alone, and nothing of queueing", async () => {
    const { document, atFirst } = await read({ ...kept, mainProcess });
    expect(atFirst).not.toContain(lag);
    const note = all(document, 'section[aria-label="Run details"] p.ld-lag');
    expect(note.map((each) => [each.textContent, each.classList.contains("t-pending")])).toEqual([[lag, true]]);
    expect(text(document)).not.toContain("queueing");
    expect(text(document)).not.toContain("bottleneck");
  });

  it("says a generator's lag as the bottleneck it may have been, and nothing of the main process", async () => {
    const { document, atFirst } = await read({ ...behind, mainProcess: { ...mainProcess, overloaded: false } });
    expect(atFirst).toContain(bottleneck);
    expect(text(document)).not.toContain("main process");
  });

  it("says both when both fell behind", async () => {
    const { document } = await read({ ...behind, mainProcess });
    expect(text(document)).toContain(bottleneck);
    expect(text(document)).toContain(lag);
  });
});

describe("a load that kept assertion records in every iteration", () => {
  const sentence = "Assertion records were kept in every iteration: latencies include their cost.";

  it("says so in Run details alone", async () => {
    const document = await open(cafeLoad({ assertionRecords: "all" }));
    expect(text(document)).not.toContain(sentence);
    await press(document, "Run details");
    expect(section(document, "Run details")?.textContent).toContain(sentence);
  });

  it("says nothing of them for a load that kept the smoke pass's alone", async () => {
    const document = await open(cafeLoad());
    await press(document, "Run details");
    expect(text(document)).not.toContain("Assertion records");
  });
});

describe("a load that abandoned iterations after its grace (D-228)", () => {
  it("says so in the verdict, and says nothing of it when none were", async () => {
    const abandoned = await open(cafeLoad({ stopped: true, abandoned: 2 }));
    expect(section(abandoned, "Load verdict")?.textContent).toContain(
      "2 iterations were still running when the 30 s grace ran out, and were abandoned."
    );
    const whole = await open(cafeLoad({ stopped: true }));
    expect(section(whole, "Load verdict")?.textContent).not.toContain("abandoned");
  });

  it("names the workers the grace ended beneath it, and none when it ended none", async () => {
    const ended = await open(cafeLoad({ stopped: true, workers: 2, abandoned: 1, endedWorkers: [{ worker: 2, during: "load" }] }));
    const lines = [...must(section(ended, "Load verdict")).querySelectorAll("p.t-failed")].map((line) => line.textContent);
    expect(lines).toEqual([
      "At least 1 iteration was still running when the 30 s grace ran out, and was abandoned.",
      "Worker 2 was ended after the 30 s grace with iterations still running: its figures since its last report are lost, and its teardown did not run.",
    ]);
    expect(section(await open(cafeLoad({ stopped: true })), "Load verdict")?.textContent).not.toContain("was ended");
  });
});

describe("a load summary written before it kept its grace and ended workers", () => {
  /** The record as the load code on main wrote it before `graceMs` and `endedWorkers`: the same, without them. */
  const older = (record: LoadSummaryRecord): LoadSummaryRecord => {
    const { graceMs: _grace, endedWorkers: _ended, ...rest } = record;
    return rest as unknown as LoadSummaryRecord;
  };

  it("draws the Load panel as for one that waited the 30 s grace and ended no worker", async () => {
    const now = text(await open(cafeLoad()));
    expect(text(await open(older(cafeLoad())))).toBe(now);
  });

  it("says what its grace abandoned, with the 30 s grace the command waited then", async () => {
    const stopped = { ...cafeLoad(), stopped: true, abandoned: 2 };
    const drawn = text(await open(older(stopped)));
    expect(drawn).toContain("2 iterations were still running when the 30 s grace ran out, and were abandoned.");
    expect(drawn).toBe(text(await open(stopped)));
  });
});
