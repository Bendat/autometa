/** Which of a load's examples a failed bound or a scenario shows, as the report's cards and the terminal both ask. */
import { describe, expect, it } from "vitest";

import type { LoadExemplar, LoadSummaryRecord, LoadThresholdOutcome } from "../../media-types.js";
import { exampleFor, exampleLine, firstFailedExample, operationKey, scenarioExample } from "../examples.js";

interface Ran {
  readonly scenario?: string;
  readonly latencyMs: number;
  readonly startMs?: number;
  readonly errorGroup?: string;
  /** Each step it ran, with the HTTP calls that step made, by operationId. */
  readonly steps?: ReadonlyArray<readonly [text: string, ...operationIds: string[]]>;
  readonly skipped?: readonly string[];
}

const exemplar = ({ scenario = "Order a coffee", latencyMs, startMs = 0, errorGroup, steps = [], skipped = [] }: Ran): LoadExemplar => ({
  scenario,
  kind: errorGroup === undefined ? "slowest" : "failed",
  ...(errorGroup === undefined ? {} : { errorGroup }),
  group: "default",
  worker: 2,
  vu: 3,
  intendedMs: startMs,
  startMs,
  latencyMs,
  serviceMs: latencyMs,
  outcome: errorGroup === undefined ? "passed" : "failed",
  view: {
    version: 1,
    feature: { keyword: "Feature", name: "Café" },
    keyword: "Scenario",
    name: scenario,
    tags: [],
    attempts: [
      {
        attempt: 0,
        status: "passed",
        logs: [],
        items: [
          ...steps.map(([text, ...operationIds]) => ({
            kind: "step" as const,
            keyword: "When ",
            text,
            status: "passed" as const,
            logs: [],
            attachments: operationIds.map((operationId) => ({
              mediaType: "application/vnd.autometa.http-exchange+json",
              bytes: 1,
              body: JSON.stringify({ version: 1, method: "POST", operationId }),
            })),
          })),
          ...skipped.map((text) => ({
            kind: "step" as const,
            keyword: "When ",
            text,
            status: "skipped" as const,
            logs: [],
            attachments: [],
          })),
        ],
      },
    ],
  },
});

const PAY = "Order a coffee › When I pay: Error: card declined";

const exemplars = [
  exemplar({ latencyMs: 900, steps: [["I order", "createOrder"]], skipped: ["I pay"] }),
  exemplar({ latencyMs: 500, steps: [["I order", "createOrder"], ["I pay", "pay"]] }),
  exemplar({ latencyMs: 40, startMs: 20, errorGroup: PAY, steps: [["I order", "createOrder"], ["I pay", "pay"]] }),
  exemplar({ latencyMs: 30, startMs: 10, errorGroup: "Order a coffee › When I order: Error: busy", steps: [["I order", "createOrder"]] }),
  exemplar({ scenario: "Read the menu", latencyMs: 2000, steps: [["I read the menu", "getMenu"]] }),
];

const step = (scenario: string, text: string, definition: string) => ({ scenario, keyword: "When", text, definition });

const record = {
  exemplars,
  scenarios: [{ scenario: "Order a coffee" }, { scenario: "Read the menu" }],
  steps: [
    step("Order a coffee", "I order", "I order"),
    step("Order a coffee", "I pay", "I pay"),
    step("Read the menu", "I read the menu", "I read the menu"),
  ].map((each) => ({ ...each, keyword: "When", operations: [] })),
  thresholds: [],
} as unknown as LoadSummaryRecord;

const bound = (target: LoadThresholdOutcome["target"], metric: string, name?: string, passed = false): LoadThresholdOutcome => ({
  target,
  ...(name === undefined ? {} : { name }),
  metric,
  bound: "< 1ms",
  comparison: "<",
  figure: 1,
  passed,
});

const latencyOf = (at: number | undefined): number | undefined => (at === undefined ? undefined : exemplars[at]?.latencyMs);

describe("the example a failed bound shows", () => {
  it.each([
    ["a scenario's time: its slowest", bound("scenario", "p95", "Order a coffee"), 900],
    ["a step's time: the slowest that ran it, not one that skipped it", bound("step", "p95", "I pay"), 500],
    ["an operation's time: the slowest that called it", bound("operation", "p95", "pay"), 500],
    ["the run's time: the slowest of all", bound("run", "p99"), 2000],
    ["the run's errors: the first that failed", bound("run", "errorRate"), 30],
    ["a step's errors: the first that failed at it", bound("step", "errorRate", "I pay"), 40],
    ["an operation's errors: the first failure that called it", bound("operation", "errors", "pay"), 40],
    ["an operation's errors with no failure kept: the slowest that called it", bound("operation", "errorRate", "getMenu"), 2000],
    ["a rate, which no iteration shows", bound("run", "rate"), undefined],
    ["drops, which never ran", bound("run", "dropped"), undefined],
    ["a step nothing kept ran", bound("step", "p95", "I leave"), undefined],
  ])("is, for %s", (_name, outcome, latency) => {
    expect(latencyOf(exampleFor(record, outcome))).toBe(latency);
  });

  it("is none of a load that kept nothing", () => {
    const { exemplars: _none, ...bare } = record;
    expect(exampleFor(bare, bound("run", "p99"))).toBeUndefined();
    expect(firstFailedExample(bare)).toBeUndefined();
  });
});

describe("the example a scenario names", () => {
  const [order, menu] = record.scenarios as [LoadSummaryRecord["scenarios"][number], LoadSummaryRecord["scenarios"][number]];

  it("is its first failure, or the one a failed bound on it, its steps or its calls shows", () => {
    expect(latencyOf(scenarioExample(record, { ...order, errors: 2 }))).toBe(30);
    expect(latencyOf(scenarioExample({ ...record, thresholds: [bound("step", "p95", "I pay")] }, { ...order, errors: 2 }))).toBe(500);
    expect(latencyOf(scenarioExample({ ...record, thresholds: [bound("operation", "p95", "getMenu")] }, { ...menu, errors: 0 }))).toBe(2000);
  });

  it("is none for a scenario with no failure and no failed bound of its own", () => {
    expect(scenarioExample(record, { ...menu, errors: 0 })).toBeUndefined();
    const elsewhere = [bound("run", "p99"), bound("step", "p95", "I pay"), bound("scenario", "p95", "Read the menu", true)];
    expect(scenarioExample({ ...record, thresholds: elsewhere }, { ...menu, errors: 0 })).toBeUndefined();
  });

  it("is said in one line", () => {
    expect(exampleLine(exemplar({ latencyMs: 33 }), "33 ms")).toBe("Example: worker 2, VU 3, 33 ms · open it in the report");
    expect(exampleLine(exemplar({ latencyMs: 33 }), "33 ms", false)).toBe(
      "Example: worker 2, VU 3, 33 ms · write the report with --format messages:<path> to open it"
    );
  });
});

describe("an operation's key", () => {
  it("is its operationId, else its method and template, else its step and method", () => {
    expect(operationKey({ method: "GET", operationId: "getMenu", template: "/menu" })).toBe("getMenu");
    expect(operationKey({ method: "GET", template: "/menu" })).toBe("GET /menu");
    expect(operationKey({ method: "GET", step: { keyword: "When", text: "I read" } })).toBe("When I read › GET");
    expect(operationKey({ method: "GET" })).toBe("GET (outside a step)");
  });
});
