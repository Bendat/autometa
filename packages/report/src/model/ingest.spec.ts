import { describe, expect, it } from "vitest";

import {
  fixtureEnvelopes,
  fixtureRun,
  scenarioNamed,
} from "../__tests__/helpers.js";
import { readRun } from "./ingest.js";
import { STATUSES, failsRun, isNoVerdict, type TreeNode } from "./types.js";

const run = fixtureRun("all-features.ndjson");

const find = (
  node: TreeNode,
  kind: TreeNode["kind"],
  name?: string
): TreeNode[] => [
  ...(node.kind === kind && (name === undefined || node.name === name)
    ? [node]
    : []),
  ...node.children.flatMap((child) => find(child, kind, name)),
];

describe("readRun: the seven statuses", () => {
  it("reads each scenario status from the outcome record, or rolls the steps up", () => {
    const statuses = Object.fromEntries(
      run.scenarios.map((scenario) => [scenario.name, scenario.status])
    );
    expect(statuses).toMatchObject({
      "Order a flat white": "passed",
      "Order a drink that is out of stock": "failed",
      "The gold card gives ten percent": "pending",
      "The student discount needs a student card": "skipped",
      "The judge abstains": "inconclusive",
      "The judge is down": "judge-error",
      "The grading budget runs out": "budget-exceeded",
    });
  });

  it("counts every status, and the totals add up to the scenarios", () => {
    expect(run.totals).toMatchObject({
      passed: 6,
      failed: 2,
      pending: 1,
      skipped: 1,
      inconclusive: 1,
      "judge-error": 1,
      "budget-exceeded": 1,
      unknown: 0,
    });
    expect(STATUSES.reduce((sum, status) => sum + run.totals[status], 0)).toBe(
      run.scenarios.length
    );
  });

  it("separates the statuses that fail the run from those that do not", () => {
    const failing = run.scenarios
      .filter((scenario) => failsRun(scenario.status))
      .map((scenario) => scenario.name);
    expect(failing.sort()).toEqual(
      [
        "Order a drink that is out of stock",
        "Pay by mastercard",
        "The judge abstains",
        "The judge is down",
        "The grading budget runs out",
      ].sort()
    );
    expect(failsRun("pending")).toBe(false);
    expect(failsRun("skipped")).toBe(false);
    expect(
      ["inconclusive", "judge-error", "budget-exceeded"].every((status) =>
        isNoVerdict(status as never)
      )
    ).toBe(true);
  });

  it("shows the step a no-verdict scenario ended on with that status, and keeps the reason", () => {
    const abstains = scenarioNamed(run, "The judge abstains");
    expect(abstains.outcome).toEqual({
      status: "inconclusive",
      reason: "the judge abstained",
    });
    expect(abstains.steps.map((step) => step.status)).toEqual([
      "passed",
      "inconclusive",
      "skipped",
    ]);
    expect(abstains.error).toBeUndefined();
  });

  it("keeps the reason of a pending or skipped scenario", () => {
    expect(
      scenarioNamed(run, "The gold card gives ten percent").outcome
    ).toEqual({
      status: "pending",
      reason: "waiting for the loyalty API",
    });
    expect(
      scenarioNamed(run, "The student discount needs a student card").outcome
        ?.reason
    ).toBe("skip-tag");
  });

  it("treats an outcome status it does not know as not passed: the step's own FAILED stands", () => {
    const envelopes = fixtureEnvelopes("all-features.ndjson").map((envelope) =>
      envelope.attachment?.body.includes('"inconclusive"')
        ? {
            attachment: {
              ...envelope.attachment,
              body: envelope.attachment.body.replace(
                "inconclusive",
                "something-new"
              ),
            },
          }
        : envelope
    );
    const changed = scenarioNamed(readRun(envelopes), "The judge abstains");
    expect(changed.status).toBe("failed");
    expect(changed.outcome).toBeUndefined();
  });
});

describe("readRun: Gherkin as Gherkin", () => {
  const [feature] = run.features;
  const orders = run.features.find(
    (candidate) => candidate.uri === "features/orders.feature"
  );
  const ordersTree = (): TreeNode => {
    if (orders === undefined) {
      throw new Error("The orders feature is not in the run");
    }
    return orders.tree;
  };

  it("reads the feature, its description and tags", () => {
    expect(feature).toBeDefined();
    expect(orders).toMatchObject({ name: "Cafe orders", tags: ["@cafe"] });
    expect(orders?.description).toContain("order drinks at the counter");
  });

  it("keeps the feature Background, and marks its steps in every scenario", () => {
    expect(orders?.tree.background?.steps.map((step) => step.text)).toEqual([
      "the till is open",
    ]);
    const flatWhite = scenarioNamed(run, "Order a flat white");
    expect(
      flatWhite.steps.map((step) => [
        step.isBackground,
        step.keyword,
        step.text,
      ])
    ).toEqual([
      [true, "Given ", "the till is open"],
      [false, "When ", "I order 1 flat white"],
      [false, "Then ", 'the total is "3.20"'],
    ]);
  });

  it("puts scenarios under their Rule, and gives the Rule's Background its own steps", () => {
    const rules = find(ordersTree(), "rule");
    expect(rules.map((rule) => rule.name)).toEqual(["Discounts"]);
    expect(rules[0]?.background?.steps.map((step) => step.text)).toEqual([
      "a loyalty card is scanned",
    ]);
    const gold = scenarioNamed(run, "The gold card gives ten percent");
    expect(gold.ruleName).toBe("Discounts");
    expect(
      gold.steps.filter((step) => step.isBackground).map((step) => step.text)
    ).toEqual(["the till is open", "a loyalty card is scanned"]);
  });

  it("makes an outline a node with Examples and one scenario per row", () => {
    const outlines = find(ordersTree(), "outline");
    expect(outlines.map((outline) => outline.name)).toEqual([
      "Pay by <method>",
    ]);
    const examples = find(outlines[0] as TreeNode, "examples");
    expect(examples.map((node) => node.name)).toEqual(["Cards"]);
    expect(examples[0]?.children).toHaveLength(2);
    const visa = run.scenarios.find(
      (scenario) => scenario.name === "Pay by visa"
    );
    expect(visa).toMatchObject({
      outlineName: "Pay by <method>",
      examplesName: "Cards",
      params: { method: "visa", receipt: "VISA 01" },
    });
  });

  it("gives every scenario a distinct, stable key", () => {
    const keys = run.scenarios.map((scenario) => scenario.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      fixtureRun("all-features.ndjson").scenarios.map(
        (scenario) => scenario.key
      )
    ).toEqual(keys);
  });

  it("reads tags and the labels and links they carry", () => {
    const flatWhite = scenarioNamed(run, "Order a flat white");
    expect(flatWhite.tags).toEqual(
      expect.arrayContaining(["@cafe", "@smoke", "@severity:critical"])
    );
    expect(flatWhite.labels).toMatchObject({ severity: "critical" });
    expect(
      scenarioNamed(run, "Order a drink that is out of stock").links
    ).toEqual([{ kind: "issue", id: "CAFE-12" }]);
  });

  it("reads a data table and a doc string with their step", () => {
    const table = scenarioNamed(run, "A table of drinks");
    const withTable = table.steps.find((step) => step.dataTable);
    expect(withTable?.dataTable).toEqual([
      ["drink", "size"],
      ["latte", "large"],
    ]);
    const withDoc = table.steps.find((step) => step.docString);
    expect(withDoc?.docString).toEqual({
      content: '{ "note": "no sugar" }',
      mediaType: "json",
    });
  });

  it("links each step to its step definition", () => {
    const step = scenarioNamed(run, "Order a flat white").steps[1];
    const definition = run.stepDefs.find(
      (candidate) => candidate.id === step?.stepDefId
    );
    expect(definition).toMatchObject({
      expression: "I order {int} {}",
      uri: "src/steps/cafe.steps.ts",
      line: 8,
    });
  });
});

describe("readRun: hooks, errors and attachments", () => {
  it("lists a scenario's hooks, named when they have a name and located when they do not", () => {
    const { hooks } = scenarioNamed(run, "Order a flat white");
    expect(hooks.map((hook) => [hook.type, hook.name, hook.status])).toEqual([
      ["before", "seed the till", "passed"],
      ["after", "at src/hooks.ts:9", "passed"],
    ]);
  });

  it("keeps the error of a failed step with its type, message and stack", () => {
    const failed = scenarioNamed(run, "Order a drink that is out of stock");
    expect(failed.error).toMatchObject({
      type: "AssertionError",
      message: "expected the total to be 4.10 but it was 0.00",
    });
    expect(failed.error?.stack).toContain("cafe.steps.ts:15:7");
    expect(failed.steps.map((step) => step.status)).toEqual([
      "passed",
      "passed",
      "passed",
      "failed",
    ]);
  });

  it("attaches the HTTP exchange record and its transcript to the step that made the call", () => {
    const failed = scenarioNamed(run, "Order a drink that is out of stock");
    const step = failed.steps.find(
      (candidate) => candidate.text === "I order 1 oat latte"
    );
    const attached = step?.attachments.map((id) => run.attachments[id]);
    expect(attached?.map((attachment) => attachment?.mediaType)).toEqual([
      "application/vnd.autometa.http-exchange+json",
      "text/plain",
    ]);
    expect(JSON.parse(attached?.[0]?.body ?? "{}")).toMatchObject({
      method: "POST",
      template: "/orders",
      status: 503,
    });
    expect(attached?.[1]?.fileName).toBe("POST /orders 503");
  });

  it("keeps the assertion record on the failing step, for the expected and actual diff", () => {
    const step = scenarioNamed(run, "Order a drink that is out of stock")
      .steps[3];
    const record = step?.attachments
      .map((id) => run.attachments[id])
      .find((a) => a?.mediaType.includes("assertion"));
    expect(JSON.parse(record?.body ?? "{}")).toMatchObject({
      failure: { expected: "4.10", actual: "0.00" },
    });
  });

  it("keeps binary attachments as base64, and text ones as text", () => {
    const step = scenarioNamed(run, "A table of drinks").steps.find(
      (candidate) => candidate.text === "I attach the notes:"
    );
    const [json, image] = (step?.attachments ?? []).map(
      (id) => run.attachments[id]
    );
    expect(json).toMatchObject({
      mediaType: "application/json",
      fileName: "notes.json",
      base64: false,
    });
    expect(image).toMatchObject({
      mediaType: "image/svg+xml",
      fileName: "cup.svg",
      base64: true,
    });
  });

  it("does not list the scenario-outcome record as an attachment", () => {
    const mediaTypes = Object.values(run.attachments).map(
      (attachment) => attachment.mediaType
    );
    expect(mediaTypes.some((type) => type.includes("scenario-outcome"))).toBe(
      false
    );
  });
});

describe("readRun: the run as a whole", () => {
  it("reads the environment from meta", () => {
    expect(run.meta).toMatchObject({
      implementation: "autometa 1.0.0-test",
      runtime: "node.js 22.0.0",
      os: "linux",
      cpu: "x64",
      ci: {
        name: "GitHub Actions",
        branch: "main",
        revision: "abc1234def5678",
      },
    });
  });

  it("takes the last attempt of a retried scenario, and marks that it passed on retry", () => {
    const retried = run.scenarios.filter(
      (scenario) => scenario.name === "The espresso machine is flaky"
    );
    expect(retried).toHaveLength(1);
    expect(retried[0]).toMatchObject({
      status: "passed",
      attempt: 1,
      marks: [{ kind: "passed-on-retry", attempts: 2 }],
    });
  });

  it("shows a feature that failed before its scenarios ran as a run problem, with its code", () => {
    expect(run.problems).toHaveLength(1);
    expect(run.problems[0]).toMatchObject({
      status: "failed",
      code: "AM2506",
      uri: "features/broken.feature",
      node: "root",
    });
  });

  it("does not list a run hook that passed", () => {
    expect(run.problems.map((problem) => problem.name)).toEqual([
      "Autometa: feature store",
    ]);
  });

  it("is finished, and not successful", () => {
    expect(run).toMatchObject({ finished: true, success: false });
    expect(run.durationMs).toBeGreaterThan(0);
  });

  it("reads an unfinished run (no testRunFinished) without inventing a verdict", () => {
    const envelopes = fixtureEnvelopes("all-features.ndjson").filter(
      (envelope) => !envelope.testRunFinished
    );
    const partial = readRun(envelopes);
    expect(partial).toMatchObject({ finished: false, success: undefined });
    expect(partial.scenarios.length).toBe(run.scenarios.length);
  });

  it("reads an empty stream as an empty run", () => {
    const empty = readRun([]);
    expect(empty.scenarios).toEqual([]);
    expect(empty.finished).toBe(false);
  });
});
