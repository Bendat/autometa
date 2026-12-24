// The Load tab's examples (performance-mode PF22, PF32): a scenario's and an error group's kept iterations, each
// opened as the report's scenario view, and the links to one from the cards that say something failed. Read in the
// built report app, like a reader would.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { LoadExemplar, LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cafeLoad, loadOnlyEnvelopes } from "./__tests__/load-summary.js";
import { manualScheduler, openReport } from "./__tests__/open.js";
import type { ReportDocument } from "./__tests__/open.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-examples-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const GROUP = "Read the menu › When I read the menu: Error: the menu is missing for ‹CAFE_TILL_CODE›";

const viewOf = (name: string, failed: boolean): LoadExemplar["view"] => ({
  version: 1,
  feature: { keyword: "Feature", name: "The café under load" },
  keyword: "Scenario",
  name,
  tags: [],
  attempts: [
    {
      attempt: 0,
      status: failed ? "failed" : "passed",
      logs: [],
      items: [
        {
          kind: "step",
          keyword: "When ",
          text: "I read the menu",
          status: failed ? "failed" : "passed",
          durationMs: 40,
          definition: { file: "src/steps/cafe.ts", line: 12 },
          ...(failed
            ? { error: { name: "Error", message: "the menu is missing for ‹CAFE_TILL_CODE›", frames: [] } }
            : {}),
          logs: [{ level: "info", source: "log", text: "asking as ‹CAFE_TILL_CODE›", at: 1 }],
          attachments: [
            {
              mediaType: "application/vnd.autometa.http-exchange+json",
              bytes: 90,
              body: JSON.stringify({ version: 1, method: "GET", template: "/menu", status: 200, durationMs: 38, attempts: 1 }),
            },
            { mediaType: "text/plain", fileName: "GET /menu 200", bytes: 30, body: "x-loyalty-pin: ‹masked›" },
          ],
        },
      ],
    },
  ],
});

const exemplar = (scenario: string, kind: LoadExemplar["kind"], latencyMs: number, more: Partial<LoadExemplar> = {}): LoadExemplar => ({
  scenario,
  kind,
  group: "default",
  worker: 2,
  vu: 3,
  intendedMs: 1200,
  startMs: 1240,
  latencyMs,
  serviceMs: latencyMs - 40,
  outcome: more.errorGroup ? "failed" : "passed",
  view: viewOf(scenario, more.errorGroup !== undefined),
  ...more,
});

const kept = [
  exemplar("Order a coffee", "slowest", 2410),
  exemplar("Order a coffee", "typical", 310),
  exemplar("Read the menu", "failed", 77, { errorGroup: GROUP }),
];

const bound = (more: Partial<LoadThresholdOutcome>): LoadThresholdOutcome => ({
  target: "scenario",
  name: "Order a coffee",
  metric: "p99",
  bound: "< 1.8s",
  comparison: "<",
  figure: 1800,
  measured: 2090,
  passed: false,
  ...more,
});

const load = (more: Partial<LoadSummaryRecord> = {}): LoadSummaryRecord =>
  cafeLoad({ errors: { [GROUP]: 2 }, exemplars: kept, thresholds: [bound({})], ...more });

// The page's timers and animation frames run when a test says so (`manualScheduler`): a fixed wait after a click was a
// race a busy CI runner lost. Each report opened gets its own; `tick` runs what the latest has scheduled.
let scheduler = manualScheduler();
const open = (record: LoadSummaryRecord): Promise<ReportDocument> => {
  scheduler = manualScheduler();
  return openReport(dir, "load", "#/x/load", loadOnlyEnvelopes(record), {}, scheduler);
};

const tick = (): Promise<void> => scheduler.flush();
const all = (document: ReportDocument, selector: string): HTMLElement[] =>
  [...document.querySelectorAll(selector)] as unknown as HTMLElement[];
const section = (document: ReportDocument, name: string): HTMLElement | undefined =>
  all(document, `section[aria-label="${name}"]`)[0];
/** Waits for what a click draws, which a loaded machine can take longer than one tick to do. */
const until = async (ready: () => boolean): Promise<void> => {
  for (let waited = 0; waited < 50 && !ready(); waited += 1) await tick();
};
const press = async (document: ReportDocument, words: RegExp, within = "#app"): Promise<void> => {
  const find = () => all(document, `${within} button`).find((button) => words.test(button.textContent ?? ""));
  await until(() => find() !== undefined);
  const found = find();
  expect(found, `button ${String(words)}`).toBeDefined();
  found?.click();
  await tick();
};
const text = (element: HTMLElement | undefined): string => element?.textContent ?? "";
const openScenario = async (document: ReportDocument, name: string): Promise<void> => {
  await press(document, /^Scenarios/);
  if (!all(document, ".ld-scenario").some((row) => row.textContent?.includes(name))) await press(document, /^All · /);
  await press(document, new RegExp(name), ".ld-scenarios");
};
const opened = (document: ReportDocument): HTMLElement[] => all(document, ".ld-example");

describe("a scenario's examples", () => {
  it("lists what was kept of it, each with its latency and start, and opens one as a scenario view", async () => {
    const document = await open(load());
    await openScenario(document, "Order a coffee");
    const scenarios = () => section(document, "Scenarios");
    expect(text(scenarios())).toContain("Examples1 slowest · 1 typical");
    await press(document, /^Examples/, "#ld-mix");
    const rows = all(document, "#ld-mix .ld-examples .lg-row");
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain("Slowest");
    expect(text(rows[0])).toContain("2.41 s");
    expect(text(rows[0])).toContain("Started 1.24 s in · worker\u00a02, VU\u00a03");
    expect(opened(document)).toEqual([]);

    await press(document, /^Open$/, "#ld-mix");
    const [view] = opened(document);
    expect(text(view)).toContain("I read the menu");
    expect(text(view)).toContain("defined at cafe.ts:12");
    expect(text(view)).toContain("GET/menu200");
    expect(text(view)).toContain("x-loyalty-pin: ‹masked›");
    expect(text(view)).toContain("asking as ‹CAFE_TILL_CODE›");
    // Its log is a line of its own, as in a scenario's view (log-rows.spec.ts), and its media type is not on the page.
    expect(all(document, ".ld-example .logline").map(text)).toContain("Log · asking as ‹CAFE_TILL_CODE›");
    expect(text(view)).not.toContain("x.cucumber.log");
    expect(text(view)).toContain("due 1.20 s");
    await press(document, /^Close$/, "#ld-mix");
    expect(opened(document)).toEqual([]);
  });
});

describe("a long list of examples", () => {
  // Six passing ones ahead of the failure the bound on errors links to.
  const many = [
    ...[900, 800, 700, 600, 500, 400].map((latency) => exemplar("Read the menu", "slowest", latency)),
    exemplar("Read the menu", "failed", 77, { errorGroup: GROUP }),
    exemplar("Read the menu", "typical", 90),
  ];
  const errors = bound({ name: "Read the menu", metric: "errorRate", bound: "< 1%", figure: 0.01, measured: 0.02 });
  const rows = (document: ReportDocument) => all(document, "#ld-mix .ld-examples .lg-row");

  it("shows five and folds the rest (DL9)", async () => {
    const document = await open(load({ exemplars: many, thresholds: [] }));
    await openScenario(document, "Read the menu");
    await press(document, /^Examples/, "#ld-mix");
    expect(rows(document)).toHaveLength(5);
    await press(document, /^3 more examples$/, "#ld-mix");
    expect(rows(document)).toHaveLength(8);
  });

  it("unfolds as far as the one a card links to", async () => {
    const document = await open(load({ exemplars: many, thresholds: [errors] }));
    await press(document, /^Open an example$/, 'section[aria-label="Threshold failed"]');
    expect(rows(document)).toHaveLength(7);
    expect(opened(document).map((view) => text(view).includes("the menu is missing"))).toEqual([true]);
  });
});

describe("an error group's examples", () => {
  it("lists its failures and opens one, its error on the step that failed", async () => {
    const document = await open(load({ thresholds: [] }));
    await press(document, /^Errors/);
    const errors = () => section(document, "Errors");
    await press(document, /^Examples/, 'section[aria-label="Errors"]');
    expect(text(errors())).toContain("1 failed");
    await press(document, /^Open$/, 'section[aria-label="Errors"]');
    expect(all(document, 'section[aria-label="Errors"] .ld-example pre.err').map(text)).toEqual([
      "the menu is missing for ‹CAFE_TILL_CODE›",
    ]);
  });
});

describe("links to an example from a card", () => {
  const follow = async (record: LoadSummaryRecord, card: string, words: RegExp) => {
    const document = await open(record);
    await press(document, words, `section[aria-label="${card}"]`);
    await until(() => opened(document).length > 0);
    const [view] = opened(document);
    return { document, view };
  };

  it("opens the slowest of a scenario whose time bound failed, in its scenario", async () => {
    const { document, view } = await follow(load(), "Threshold failed", /^Open an example$/);
    expect(opened(document)).toHaveLength(1);
    expect(text(view)).toContain("latency 2.41 s");
    expect(all(document, ".ld-scenario[aria-expanded=true] .ld-clamp").map(text)).toEqual(["Order a coffee"]);
  });

  it("opens the first failure of a bound on errors, from the lead card and from the card of a stopOnFail stop", async () => {
    const errors = bound({ name: "Read the menu", metric: "errorRate", bound: "< 1%", figure: 0.01, measured: 0.02 });
    const lead = await follow(load({ thresholds: [errors] }), "Threshold failed", /^Open an example$/);
    expect(text(lead.view)).toContain("the menu is missing");
    const { passed: _passed, measured: _measured, ...stopping } = errors;
    const stopped = await follow(
      load({ thresholds: [{ ...errors, stopOnFail: true }], stopped: true, stoppedBy: { ...stopping, failingMs: 30_000 } }),
      "Stopped by stopOnFail",
      /^Open an example$/
    );
    expect(text(stopped.view)).toContain("the menu is missing");
  });

  it.each([
    ["Stopped: a worker ended", { worker: 2, error: "AM3608: Worker 2 of the load ended." }],
    ["Stopped at the duration limit", { limit: "duration" as const, durationMs: 60_000 }],
  ])("opens a failed iteration from the card %j, and the card below opens its own", async (card, stoppedBy) => {
    const { view } = await follow(load({ stopped: true, stoppedBy }), card, /^Open a failed iteration$/);
    expect(text(view)).toContain("the menu is missing");
    const below = await follow(load({ stopped: true, stoppedBy }), "Threshold failed", /^Open an example$/);
    expect(text(below.view)).toContain("latency 2.41 s");
  });
});

describe("the lead card of a time bound on a step, a call or the run", () => {
  /** The same view with its step renamed, and its exchange left out when the iteration made no call. */
  const ran = (step: string, calls = true): LoadExemplar["view"] => {
    const view = viewOf("Order a coffee", false);
    return {
      ...view,
      attempts: view.attempts.map((attempt) => ({
        ...attempt,
        items: attempt.items.map((item) => ({ ...item, text: step, attachments: calls ? item.attachments : [] })),
      })),
    };
  };
  const each = [
    exemplar("Order a coffee", "slowest", 2410, { view: ran("I wait for a table", false) }),
    exemplar("Order a coffee", "slowest", 700, { view: ran("I order an espresso", false) }),
    exemplar("Order a coffee", "slowest", 500, { view: ran("I order an espresso", false) }),
    exemplar("Read the menu", "slowest", 2000),
  ];

  it.each([
    ["a step", bound({ target: "step", name: "I order an espresso", metric: "p95" }), "latency 700 ms"],
    ["an operation", bound({ target: "operation", name: "GET /menu", metric: "p95" }), "latency 2.00 s"],
    ["the run", { ...bound({ target: "run", metric: "p99" }), name: undefined }, "latency 2.41 s"],
  ])("of %s opens the slowest example that it bounds", async (_target, outcome, latency) => {
    const { name, ...rest } = outcome;
    const document = await open(load({ exemplars: each, thresholds: [name === undefined ? rest : outcome as LoadThresholdOutcome] }));
    await press(document, /^Open an example$/, 'section[aria-label="Threshold failed"]');
    await until(() => opened(document).length > 0);
    expect(opened(document)).toHaveLength(1);
    expect(text(opened(document)[0])).toContain(latency);
  });
});

describe("a load that kept nothing", () => {
  it("offers no examples anywhere", async () => {
    const { exemplars: _none, ...record } = load({ stopped: true, stoppedBy: { worker: 2, error: "gone" } });
    const document = await open(record);
    await openScenario(document, "Order a coffee");
    await press(document, /^Errors/);
    expect(text(all(document, "#app")[0])).not.toMatch(/Examples|Open an example|Open a failed/);
  });
});
