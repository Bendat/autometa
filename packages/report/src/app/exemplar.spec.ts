import type { LoadExemplar, LoadSummaryRecord } from "@autometa/messages";
import type { ViewItem } from "@autometa/messages/view";
import { describe, expect, it } from "vitest";

import { cafeLoad } from "../__tests__/load-summary.js";
import { exemplarsFor, exemplarScenario, failurePlaceOf, groupExemplars, linkedExemplar, scenarioExemplars } from "./exemplar.js";
import { errorGroupsOf } from "./load-summary.js";

const view: LoadExemplar["view"] = {
  version: 1,
  feature: { keyword: "Feature", name: "Café", uri: "features/cafe.feature" },
  keyword: "Scenario",
  name: "Order a coffee",
  tags: [],
  attempts: [
    {
      attempt: 0,
      status: "failed",
      logs: [{ level: "warn", source: "log", text: "outside any step", at: 2 }],
      items: [
        { kind: "hook", text: "Before: open the till", hook: "beforeScenario", status: "passed", durationMs: 2, logs: [], attachments: [] },
        {
          kind: "step",
          keyword: "Given ",
          text: "the café is open",
          origin: "background",
          status: "passed",
          durationMs: 1,
          logs: [],
          attachments: [],
        },
        {
          kind: "step",
          keyword: "When ",
          text: "I order a coffee",
          status: "failed",
          durationMs: 40,
          definition: { file: "src/steps/cafe.ts", line: 7 },
          error: { name: "Error", message: "till closed", frames: [{ text: "at order (cafe.ts:9)", framework: false }] },
          logs: [{ level: "info", source: "console", text: "ordering", at: 1 }],
          attachments: [
            { mediaType: "application/vnd.autometa.http-exchange+json", bytes: 20, body: '{"method":"POST"}' },
            { mediaType: "image/png", bytes: 3 },
          ],
        },
        { kind: "step", keyword: "Then ", text: "I get it", status: "skipped", logs: [], attachments: [] },
        { kind: "hook", text: "After", hook: "afterScenario", status: "passed", durationMs: 1, logs: [], attachments: [] },
      ],
      error: { name: "Error", message: "owned by no item", frames: [] },
    },
  ],
};

const exemplar = (more: Partial<LoadExemplar>): LoadExemplar => ({
  scenario: "Order a coffee",
  kind: "slowest",
  group: "default",
  worker: 1,
  vu: 1,
  intendedMs: 10,
  startMs: 10,
  latencyMs: 100,
  serviceMs: 100,
  outcome: "passed",
  view,
  ...more,
});

describe("an exemplar's hooks", () => {
  const hook = (text: string, more: Partial<ViewItem> = {}): ViewItem => ({ kind: "hook", text, status: "passed", logs: [], attachments: [], ...more });
  const step = (text: string, status: ViewItem["status"] = "passed"): ViewItem => ({ kind: "step", keyword: "Given ", text, status, logs: [], attachments: [] });
  const withItems = (items: ViewItem[]): LoadExemplar["view"] => ({ ...view, attempts: [{ attempt: 0, status: "failed", logs: [], items }] });

  it("are of the kind their view says, wherever they ran: a BeforeStep on each step is set-up, failed or not", () => {
    const boom = { name: "Error", message: "the till jammed", frames: [] };
    const scenario = exemplarScenario(
      withItems([
        hook("BeforeStep: warm the till", { hook: "beforeStep" }),
        step("the café is open"),
        hook("BeforeStep: warm the till", { hook: "beforeStep", status: "failed", error: boom }),
        step("I order a coffee", "skipped"),
        hook("BeforeStep", { hook: "beforeStep", status: "skipped" }),
        step("I get it", "skipped"),
        hook("AfterStep", { hook: "afterStep" }),
      ]),
      []
    );
    expect(scenario.hooks.map((each) => [each.type, each.hook, each.name, each.status])).toEqual([
      ["before", "beforeStep", "warm the till", "passed"],
      ["before", "beforeStep", "warm the till", "failed"],
      ["before", "beforeStep", "", "skipped"],
      ["after", "afterStep", "", "passed"],
    ]);
    expect(scenario.hooks[1]?.error?.message).toBe("the till jammed");
  });

  it("of a view written before hooks said their kind keep their label as it is, and say neither before nor after", () => {
    const scenario = exemplarScenario(withItems([hook("Before: open the till"), step("the café is open"), hook("BeforeStep")]), []);
    expect(scenario.hooks.map((each) => [each.type, each.hook, each.name])).toEqual([
      [undefined, undefined, "Before: open the till"],
      [undefined, undefined, "BeforeStep"],
    ]);
  });

  it("of a run hook keep its name, or none when the label names only its kind", () => {
    const scenario = exemplarScenario(
      withItems([hook("BeforeAll: open the till", { hook: "beforeAll" }), hook("BeforeRun hook", { hook: "beforeRun" })]),
      []
    );
    expect(scenario.hooks.map((each) => [each.type, each.name])).toEqual([
      ["before", "open the till"],
      ["before", ""],
    ]);
  });
});

describe("where an exemplar's failure was", () => {
  it("is the period it was due in, its scenario, and the definition of the step it failed in", () => {
    const record: LoadSummaryRecord = {
      ...cafeLoad(),
      periods: [
        { name: "busy", fromMs: 0, toMs: 60_000, scenarios: [], steps: [], operations: [] },
        { name: "quiet", fromMs: 60_000, toMs: 120_000, scenarios: [], steps: [], operations: [] },
      ],
    };
    const failing: LoadExemplar["view"] = {
      ...view,
      attempts: [
        {
          attempt: 0,
          status: "failed",
          logs: [],
          items: [
            { kind: "step", keyword: "When ", text: "I order an espresso", status: "passed", logs: [], attachments: [] },
            { kind: "step", keyword: "Then ", text: "the order is ready within 3 minutes", status: "failed", logs: [], attachments: [] },
          ],
        },
      ],
    };
    const place = failurePlaceOf(record, exemplar({ kind: "failed", intendedMs: 75_000, view: failing }));
    expect(place).toEqual({ period: "quiet", scenario: expect.objectContaining({ scenario: "Order a coffee" }), definition: "the order is ready within {int} minutes" });
    // Due outside every period, and failed in no step: the scenario only.
    const outside = failurePlaceOf(record, exemplar({ kind: "failed", intendedMs: 130_000 }));
    expect(outside).toEqual({ scenario: expect.objectContaining({ scenario: "Order a coffee" }) });
  });
});

describe("an exemplar as the report's scenario view draws it", () => {
  it("is the steps, hooks, attachments and logs of its view, with the run's definitions", () => {
    const definition = { id: "d1", expression: "I order a {word}", type: "cucumber", uri: "src/steps/cafe.ts", line: 7 };
    const scenario = exemplarScenario(view, [definition]);
    expect(scenario.hooks.map((hook) => [hook.type, hook.hook, hook.name])).toEqual([
      ["before", "beforeScenario", "open the till"],
      ["after", "afterScenario", ""],
    ]);
    expect(scenario.steps.map((step) => `${step.keyword}${step.text} ${step.status} ${step.isBackground}`)).toEqual([
      "Given the café is open passed true",
      "When I order a coffee failed false",
      "Then I get it skipped false",
    ]);
    const [, order] = scenario.steps;
    expect(order && scenario.definitionOf(order)).toEqual(definition);
    expect(order?.error).toEqual({ type: "Error", message: "till closed", stack: "at order (cafe.ts:9)" });
    // Its log first, then what it attached; an attachment whose body was not kept says its size.
    expect(order?.attachments.map((id) => [scenario.attachments[id]?.mediaType, scenario.attachments[id]?.body])).toEqual([
      ["text/x.cucumber.log+plain;source=console", "ordering"],
      ["application/vnd.autometa.http-exchange+json", '{"method":"POST"}'],
      ["text/plain", "image/png, 3 bytes: not kept with the load"],
    ]);
    expect(scenario.loose.map((id) => scenario.attachments[id]?.mediaType)).toEqual(["text/x.cucumber.log+plain;level=warn"]);
    expect(scenario.error).toEqual({ type: "Error", message: "owned by no item", stack: undefined });
    // Without the run's definitions, where the view says it is defined.
    const bare = exemplarScenario(view, []);
    expect(bare.steps.map((step) => bare.definitionOf(step))).toEqual([
      undefined,
      expect.objectContaining({ uri: "src/steps/cafe.ts", line: 7 }),
      undefined,
    ]);
  });
});

const GROUP = "Order a coffee › When I order an espresso: Error: till closed";

const record = (exemplars: LoadExemplar[]): LoadSummaryRecord =>
  cafeLoad({ exemplars, errors: { [GROUP]: 2 } });

describe("which exemplars the Load tab lists and links", () => {
  const slowest = exemplar({ latencyMs: 900 });
  const slower = exemplar({ latencyMs: 700, outcome: "failed", errorGroup: GROUP, startMs: 500, intendedMs: 500 });
  const first = exemplar({ kind: "failed", latencyMs: 40, outcome: "failed", errorGroup: GROUP, startMs: 100, intendedMs: 100 });
  const menu = exemplar({ scenario: "Read the menu", latencyMs: 2000, kind: "typical" });
  const load = record([slowest, slower, first, menu]);

  it("lists a scenario's and an error group's, by their place in the record", () => {
    expect(scenarioExemplars(load, "Order a coffee").map(({ at }) => at)).toEqual([0, 1, 2]);
    expect(errorGroupsOf(load).map((group) => groupExemplars(load, group).map(({ at }) => at))).toEqual([[1, 2]]);
    expect(exemplarsFor(load, [0, 2]).map(({ exemplar: each }) => each.latencyMs)).toEqual([900, 40]);
  });

  it("links a failed bound on a scenario or on errors to an example of it: a time to the slowest, an error to the first", () => {
    const outcome = (more: Partial<LoadSummaryRecord["thresholds"][number]>) => ({
      target: "scenario" as const,
      name: "Order a coffee",
      metric: "p95",
      bound: "< 1ms",
      comparison: "<" as const,
      figure: 1,
      passed: false,
      ...more,
    });
    expect(linkedExemplar(load, outcome({}))?.at).toBe(0);
    expect(linkedExemplar(load, outcome({ metric: "errorRate" }))?.at).toBe(2);
    const { name: _name, ...run } = outcome({ target: "run", metric: "errorRate" });
    expect(linkedExemplar(load, run)?.at).toBe(2);
    // A time bound on the whole run shows the slowest of all.
    expect(linkedExemplar(load, { ...run, metric: "p95" })?.at).toBe(3);
    expect(linkedExemplar(load, { ...run, metric: "rate" })).toBeUndefined();
    expect(linkedExemplar(record([]), outcome({}))).toBeUndefined();
  });
});
