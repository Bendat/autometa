import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { generatePickles, parseGherkin } from "@autometa/gherkin";
import type { TestEvent } from "@autometa/events";
import { describe, expect, it } from "vitest";

import { Script, failure, picklesOf } from "../../__tests__/script.js";
import { CAFE, FEATURE_URI, STEPS_FILE, captureEvents, captureView, reduce } from "./capture.js";

const WITH_BACKGROUND = `Feature: Till

  Background:
    Given the till is open

  Rule: Weekday prices

    Scenario: A latte
      When a customer orders a latte
      Then they are charged 3.60
`;

const OUTLINE = `Feature: Pricing

  Scenario Outline: Pricing a <size> drink
    When a customer orders a <size> latte
    Then they are charged <price>

    Examples: Sizes
      | size  | price |
      | small | 3.20  |
      | large | 4.30  |
`;

function onlyPickle(source: string, index = 0) {
  const pickle = picklesOf("features/till.feature", source)[index];
  if (!pickle) {
    throw new Error("no pickle");
  }
  return pickle;
}

describe("createScenarioViews: the capture's failing scenario", () => {
  it("is one view with six items in the order they ran", async () => {
    const view = await captureView();
    const [attempt] = view.attempts;
    expect(view.version).toBe(1);
    expect(view.attempts).toHaveLength(1);
    expect(attempt?.items.map((item) => item.status)).toEqual([
      "passed",
      "passed",
      "failed",
      "skipped",
      "skipped",
      "skipped",
    ]);
    expect(attempt?.items.map((item) => `${item.keyword}${item.text}`)).toEqual([
      "Given the customer is Maya",
      "When the customer orders 2 latte",
      "Then the order was accepted",
      "And the order total is 8",
      "And the bill is 8",
      'And the customer is still "Maya"',
    ]);
    expect(attempt?.status).toBe("failed");
    expect(attempt?.durationMs).toBe(48);
    expect(view.outcome).toEqual({ status: "failed", attempts: 1 });
  });

  it("names the feature and the scenario, with the keywords as written", async () => {
    const view = await captureView();
    expect(view.feature).toEqual({
      keyword: "Feature",
      name: "Orders share what a scenario created",
      uri: FEATURE_URI,
    });
    expect(view.keyword).toBe("Scenario");
    expect(view.name).toBe("Steps share the order an earlier step placed");
    expect(view.location).toEqual({ file: FEATURE_URI, line: 3, column: 3 });
  });

  it("puts the log entry on the third step, as an info entry from the log API", async () => {
    const view = await captureView();
    const items = view.attempts[0]?.items ?? [];
    expect(items[2]?.logs).toEqual([
      { level: "info", source: "log", text: "placed order 201", at: expect.any(Number) },
    ]);
    expect(items[1]?.logs).toEqual([]);
  });

  it("gives the failed step the thrown error's own name, message and the line that threw", async () => {
    const view = await captureView();
    const failed = view.attempts[0]?.items[2];
    expect(failed?.error?.name).toBe("EnsureError");
    expect(failed?.error?.message).toContain("Expected: 200");
    expect(failed?.error?.location).toEqual({
      file: "src/groups/api/orders/orders.steps.ts",
      line: 43,
      column: 31,
    });
    // The attempt does not repeat what its item owns.
    expect(view.attempts[0]?.error).toBeUndefined();
  });

  it("flags the frames by the framework rule: the assertion library's four are the framework's, the step file's is not", async () => {
    const view = await captureView();
    const frames = view.attempts[0]?.items[2]?.error?.frames ?? [];
    expect(frames.map((frame) => frame.framework)).toEqual([true, true, true, true, false]);
    expect(frames[4]).toEqual({
      text: "at Object.handler (src/groups/api/orders/orders.steps.ts:43:31)",
      location: { file: "src/groups/api/orders/orders.steps.ts", line: 43, column: 31 },
      framework: false,
    });
    // A frame outside the project root keeps its whole path, with forward slashes.
    expect(frames[0]?.location?.file).toMatch(/\/packages\/assertions\/src\/ensure\.ts$/);
    expect(frames[0]?.location?.file).not.toContain("\\");
  });

  it("writes the feature line of each step, and the definition where the caller knows it", async () => {
    const view = await captureView();
    const items = view.attempts[0]?.items ?? [];
    expect(items[2]?.location).toEqual({ file: FEATURE_URI, line: 6, column: 5 });
    expect(items[2]?.definition).toEqual({
      file: "src/groups/api/orders/orders.steps.ts",
      line: 41,
      column: 1,
    });
    expect(items[0]?.definition).toBeUndefined();
  });

  it("is plain data: it survives a trip through JSON unchanged", async () => {
    const view = await captureView();
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });

  it("calls onScenario once, when the scenario that carries the outcome completes", async () => {
    const events = captureEvents();
    const withoutOutcome = events.filter((event) => event.type !== "scenario.completed");
    expect(await reduce(withoutOutcome)).toEqual([]);
    expect(await reduce(events)).toHaveLength(1);
  });
});

describe("createScenarioViews: other scenarios", () => {
  it("gives a scenario that passed its items and no error", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0, { durationMs: 1 })
      .step(1, { durationMs: 2 })
      .step(2, { durationMs: 3 })
      .scenarioCompleted({ status: "passed", durationMs: 7, outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events, { root: CAFE });
    expect(view?.attempts[0]?.items.map((item) => item.status)).toEqual(["passed", "passed", "passed"]);
    expect(view?.attempts[0]?.error).toBeUndefined();
    expect(view?.attempts[0]?.items.every((item) => item.error === undefined)).toBe(true);
    expect(view?.rule).toEqual({ keyword: "Rule", name: "Weekday prices" });
  });

  it("marks the steps that come from the Background", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0)
      .step(1)
      .step(2)
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.items.map((item) => item.origin)).toEqual(["background", undefined, undefined]);
  });

  it("makes a hook that failed an item, and lists the steps that never ran as skipped", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const error = failure("the till is locked");
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .hook("beforeScenario", {
        hookId: "h1",
        name: "open the till",
        source: `${join(CAFE, "src", "hooks.ts")}:7:3`,
        status: "failed",
        durationMs: 5,
        error,
      })
      .hook("afterScenario", { hookId: "h2", name: "close the till" })
      .scenarioCompleted({
        status: "failed",
        error,
        outcome: { status: "failed", attempts: 1 },
      });
    const [view] = await reduce(script.events);
    const items = view?.attempts[0]?.items ?? [];
    expect(items.map((item) => [item.kind, item.text, item.status])).toEqual([
      ["hook", "Before: open the till", "failed"],
      ["step", "the till is open", "skipped"],
      ["step", "a customer orders a latte", "skipped"],
      ["step", "they are charged 3.60", "skipped"],
      ["hook", "After: close the till", "passed"],
    ]);
    expect(items[0]?.location).toEqual({ file: "src/hooks.ts", line: 7, column: 3 });
    expect(items[0]?.error?.message).toBe("the till is locked");
    expect(view?.attempts[0]?.error).toBeUndefined();
  });

  it("gives a failure no item owns to the attempt", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const error = failure("Scenario timed out after 5000 ms", "ExecutionTimeoutError");
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0)
      .scenarioCompleted({ status: "failed", error, outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.error?.name).toBe("ExecutionTimeoutError");
    expect(view?.attempts[0]?.error?.location?.line).toBe(12);
  });

  it("carries an outline's row, and ends once for the row", async () => {
    const [small] = picklesOf("features/pricing.feature", OUTLINE);
    if (!small) {
      throw new Error("no pickle");
    }
    const feature = small.feature;
    const script = new Script(small);
    const outline = {
      id: small.scenario.id,
      keyword: "Scenario Outline",
      name: "Pricing a <size> drink",
      tags: [],
      steps: [],
      exampleGroups: [],
      compiledScenarios: [
        {
          id: small.id,
          keyword: "Scenario Outline",
          name: small.name,
          tags: [],
          steps: [],
          exampleIndex: 0,
          exampleGroupId: "g1",
          scenarioOutlineId: small.scenario.id,
        },
      ],
    };
    const group = {
      id: "g1",
      keyword: "Examples",
      name: "Sizes",
      tags: [],
      tableHeader: ["size", "price"],
      tableBody: [
        ["small", "3.20"],
        ["large", "4.30"],
      ],
    };
    const outcome = { status: "passed" as const, attempts: 1 };
    const events: TestEvent[] = [
      { type: "example.started", feature, scenarioOutline: outline, example: group, pickle: small, id: "x1", timestamp: 1 },
      ...script.scenarioStarted().step(0).step(1).scenarioCompleted({ status: "passed", outcome }).events,
      {
        type: "example.completed",
        feature,
        scenarioOutline: outline,
        example: group,
        pickle: small,
        id: "x2",
        timestamp: 99,
        metadata: { status: "passed", outcome },
      },
    ];
    const views = await reduce(events);
    expect(views).toHaveLength(1);
    expect(views[0]?.outline).toEqual({ keyword: "Scenario Outline", name: "Pricing a <size> drink" });
    expect(views[0]?.example).toEqual({ index: 0, values: { size: "small", price: "3.20" } });
    expect(views[0]?.keyword).toBe("Example");
    expect(views[0]?.name).toBe("Pricing a small drink");
  });

  it("reports a scenario that was skipped without running as one view with no items and its reason", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const script = new Script(pickle);
    script.scenarioStarted().scenarioCompleted({
      status: "skipped",
      reason: "tag-filter",
      outcome: { status: "skipped", attempts: 0 },
    });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.items).toEqual([]);
    expect(view?.attempts[0]?.status).toBe("skipped");
    expect(view?.attempts[0]?.reason).toBe("tag-filter");
  });

  it("reads the reason a scenario is pending from its result", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0)
      .step(1, { status: "skipped" })
      .step(2, { status: "skipped" })
      .scenarioCompleted({
        status: "pending",
        result: { status: "pending", reason: "waiting for the menu" },
        outcome: { status: "pending", attempts: 1 },
      });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.status).toBe("pending");
    expect(view?.attempts[0]?.reason).toBe("waiting for the menu");
  });

  it("keeps an attempt that will be retried, and ends with the one that carries the outcome", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0)
      .step(1, { status: "failed", error: failure("first try") })
      .step(2, { status: "skipped" })
      .scenarioCompleted({ status: "failed", attempt: 0, willBeRetried: true })
      .scenarioStarted()
      .step(0)
      .step(1)
      .step(2)
      .scenarioCompleted({
        status: "passed",
        attempt: 1,
        outcome: { status: "passed", attempts: 2, flaky: true },
      });
    const views = await reduce(script.events);
    expect(views).toHaveLength(1);
    expect(views[0]?.attempts.map((attempt) => [attempt.attempt, attempt.status])).toEqual([
      [0, "failed"],
      [1, "passed"],
    ]);
    expect(views[0]?.attempts[0]?.items[1]?.error?.message).toBe("first try");
    expect(views[0]?.outcome).toEqual({ status: "passed", attempts: 2, flaky: true });
  });

  it("makes no view for a repeated scenario whose run stopped between repetitions: no outcome, no verdict to print", async () => {
    const pickle = onlyPickle(WITH_BACKGROUND);
    const script = new Script(pickle);
    script
      .scenarioStarted({ attempt: 0, repeat: { index: 0, of: 3 } })
      .step(0)
      .step(1)
      .step(2)
      .scenarioCompleted({ status: "passed", attempt: 0, repeat: { index: 0, of: 3 } });
    expect(await reduce(script.events)).toEqual([]);
  });

  it("keeps scenarios that run at the same time apart", async () => {
    const [first, second] = picklesOf(
      "features/two.feature",
      `Feature: Two\n\n  Scenario: One\n    Given a\n\n  Scenario: Two\n    Given b\n`
    );
    if (!first || !second) {
      throw new Error("no pickles");
    }
    const a = new Script(first);
    const b = new Script(second);
    a.scenarioStarted().step(0, {}, () => a.attach("from a", "text/x.cucumber.log+plain", { step: 0 }));
    b.scenarioStarted().step(0, { status: "failed", error: failure("b broke") });
    a.scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    b.scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const views = await reduce([...a.events.slice(0, 3), ...b.events, ...a.events.slice(3)]);
    expect(views.map((view) => view.name)).toEqual(["Two", "One"]);
    expect(views[1]?.attempts[0]?.items[0]?.logs.map((entry) => entry.text)).toEqual(["from a"]);
    expect(views[0]?.attempts[0]?.items[0]?.logs).toEqual([]);
  });
});

describe("createScenarioViews: what an item carries", () => {
  function steppedScript(): { script: Script; pickle: ReturnType<typeof onlyPickle> } {
    const pickle = onlyPickle(`Feature: F\n\n  Scenario: S\n    Given a thing\n`);
    return { script: new Script(pickle), pickle };
  }

  it("lists an attachment by name, media type and size, never its body, and reads a log entry's text", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .step(0, {}, () => {
        script.attach('{"id":1}', "application/json", { step: 0, name: "order payload" });
        script.attach("AAAA", "image/png", { step: 0, fileName: "a.png", encoding: "base64" });
        script.attach("héllo", "text/x.cucumber.log+plain", { step: 0 });
        script.attach("outside", "text/x.cucumber.log+plain", {});
      })
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const item = view?.attempts[0]?.items[0];
    expect(item?.attachments).toEqual([
      { name: "order payload", mediaType: "application/json", bytes: 8 },
      { fileName: "a.png", mediaType: "image/png", bytes: 3 },
    ]);
    expect(item?.logs.map((entry) => entry.text)).toEqual(["héllo"]);
    expect(view?.attempts[0]?.logs.map((entry) => entry.text)).toEqual(["outside"]);
  });

  it("keeps each text attachment's body, masked, only in a load's views", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .step(0, {}, () => {
        script.attach('{"token":"hunter2"}', "application/vnd.autometa.http-exchange+json", { step: 0 });
        script.attach("AAAA", "image/png", { step: 0, fileName: "a.png", encoding: "base64" });
      })
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const redact = (text: string): string => text.replace(/hunter2/g, "***");
    const [listed] = await reduce(script.events, { redact });
    expect(listed?.attempts[0]?.items[0]?.attachments.map((attachment) => Object.keys(attachment))).toEqual([
      ["mediaType", "bytes"],
      ["fileName", "mediaType", "bytes"],
    ]);
    const [view] = await reduce(script.events, { redact, withBodies: true });
    // A binary body is never kept: its bytes are counted, and nothing of it is read.
    expect(view?.attempts[0]?.items[0]?.attachments).toEqual([
      { mediaType: "application/vnd.autometa.http-exchange+json", bytes: 19, body: '{"token":"***"}' },
      { fileName: "a.png", mediaType: "image/png", bytes: 3 },
    ]);
  });

  it("never decodes the body of an attachment that is not a log entry", async () => {
    // Decoding is for log entries only: a screenshot's bytes are counted, not decoded (a large one would cost
    // time and memory for nothing), so a body that is not even valid base64 is still just listed.
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .step(0, {}, () => {
        script.attach("not base64 at all!", "image/png", { step: 0, fileName: "shot.png", encoding: "base64" });
        script.attach(Buffer.from("décodé").toString("base64"), "text/x.cucumber.log+plain", {
          step: 0,
          encoding: "base64",
        });
      })
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const item = view?.attempts[0]?.items[0];
    expect(item?.attachments).toEqual([{ fileName: "shot.png", mediaType: "image/png", bytes: 13 }]);
    expect(item?.logs.map((entry) => entry.text)).toEqual(["décodé"]);
  });

  it("reads the level and the source of a log entry from its media type (D-134 item 8)", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .step(0, {}, () => {
        script.attach("plain", "text/x.cucumber.log+plain", { step: 0 });
        script.attach("slow", "text/x.cucumber.log+plain;level=warn", { step: 0 });
        script.attach("placed order 201", "text/x.cucumber.log+plain;source=console", { step: 0 });
        script.attach("boom", "text/x.cucumber.log+plain;level=error;source=console", { step: 0 });
        script.attach("detail", "text/x.cucumber.log+plain;level=debug", { step: 0 });
        script.attach("not a log line", "text/plain", { step: 0 });
      })
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const item = view?.attempts[0]?.items[0];
    expect(item?.logs.map(({ level, source, text }) => ({ level, source, text }))).toEqual([
      { level: "info", source: "log", text: "plain" },
      { level: "warn", source: "log", text: "slow" },
      { level: "info", source: "console", text: "placed order 201" },
      { level: "error", source: "console", text: "boom" },
      { level: "debug", source: "log", text: "detail" },
    ]);
    // Only a log entry is a log entry: the plain text attachment is listed as an attachment.
    expect(item?.attachments.map((attachment) => attachment.mediaType)).toEqual(["text/plain"]);
  });

  it("masks secrets in every string of the view", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .step(0, { status: "failed", error: failure("token hunter2 rejected") }, () => {
        script.attach("sent hunter2", "text/x.cucumber.log+plain", { step: 0 });
      })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events, { redact: (text) => text.replace(/hunter2/g, "***") });
    const json = JSON.stringify(view);
    expect(json).not.toContain("hunter2");
    expect(view?.attempts[0]?.items[0]?.error?.message).toBe("token *** rejected");
    expect(view?.attempts[0]?.items[0]?.error?.frames[0]?.text).toContain("steps/bar.steps.ts");
  });

  it("names a diagnostic's code, and unwraps the runner's wrapper to the error that was thrown", async () => {
    const { script } = steppedScript();
    const inner = Object.assign(failure("AM2502: the table has no header", "DiagnosticError"), { code: "AM2502" });
    const wrapper = Object.assign(new Error(inner.message), { name: "GherkinStepError", cause: inner });
    script
      .scenarioStarted()
      .step(0, { status: "failed", error: wrapper })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const error = view?.attempts[0]?.items[0]?.error;
    expect(error?.name).toBe("DiagnosticError");
    expect(error?.code).toBe("AM2502");
  });

  it("describes a thrown value that is not an error", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .step(0, { status: "failed", error: "plain text" })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.items[0]?.error).toEqual({ name: "Error", message: "plain text", frames: [] });
  });

  it("has a stack with no frame of the project's and no location", async () => {
    const { script } = steppedScript();
    const error = new Error("timed out");
    error.stack = "Error: timed out\n    at new Promise (<anonymous>)\n    at node:internal/timers:1:1";
    script
      .scenarioStarted()
      .step(0, { status: "failed", error })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const viewError = view?.attempts[0]?.items[0]?.error;
    expect(viewError?.location).toBeUndefined();
    expect(viewError?.frames.map((frame) => frame.framework)).toEqual([true, true]);
  });

  it("turns a file URL in a stack into a path", async () => {
    const { script } = steppedScript();
    const error = new Error("x");
    error.stack = `Error: x\n    at async run (file://${STEPS_FILE.replace(/\\/g, "/").replace(/^([A-Za-z]:)/, "/$1")}:9:2)`;
    script
      .scenarioStarted()
      .step(0, { status: "failed", error })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.items[0]?.error?.location).toEqual({
      file: "src/groups/api/orders/orders.steps.ts",
      line: 9,
      column: 2,
    });
    expect(view?.attempts[0]?.items[0]?.error?.frames[0]?.text).toBe(
      "at async run (src/groups/api/orders/orders.steps.ts:9:2)"
    );
  });

  it("says each hook item's kind as it was recorded, whatever the step it ran around", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .hook("beforeScenario", { hookId: "h1", name: "open the till" })
      .hook("beforeStep", { hookId: "h2", step: 0 })
      .step(0)
      .hook("afterStep", { hookId: "h3", step: 0 })
      .hook("afterScenario", { hookId: "h4" })
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const hooks = (view?.attempts[0]?.items ?? []).filter((item) => item.kind === "hook");
    expect(hooks.map((item) => [item.text, item.hook])).toEqual([
      ["Before: open the till", "beforeScenario"],
      ["BeforeStep", "beforeStep"],
      ["AfterStep", "afterStep"],
      ["After", "afterScenario"],
    ]);
    // A step says no hook kind.
    expect(view?.attempts[0]?.items.find((item) => item.kind === "step")).not.toHaveProperty("hook");
  });

  it("ignores a hook that belongs to no scenario", async () => {
    const { script } = steppedScript();
    script
      .scenarioStarted()
      .featureHook("beforeFeature", { hookId: "f1", name: "warm up" })
      .step(0)
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.items.map((item) => item.kind)).toEqual(["step"]);
  });
});

describe("createScenarioViews: errors that no item owns", () => {
  const SOURCE = "Feature: F\n\n  Scenario: S\n    Given a\n    When b\n";
  const pickle = () => {
    const found = picklesOf("features/a.feature", SOURCE)[0];
    if (!found) {
      throw new Error("no pickle");
    }
    return found;
  };

  it("shows the step's own failure when its handler and its AfterStep hook both fail", async () => {
    const handler = failure("the handler broke");
    const hook = failure("the hook broke");
    const combined = Object.assign(new Error("both"), { cause: [handler, hook] });
    const wrapper = Object.assign(new Error("both"), { name: "GherkinStepError", cause: combined });
    const script = new Script(pickle());
    script
      .scenarioStarted()
      .step(0, { status: "failed", error: handler }, () => {
        script.hook("afterStep", { hookId: "h", step: 0, status: "failed", error: hook });
      })
      .scenarioCompleted({ status: "failed", error: wrapper, outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events.filter((event) => event.type !== "step.completed"));
    const items = view?.attempts[0]?.items ?? [];
    const step = items.find((item) => item.kind === "step" && item.text === "a");
    const afterStep = items.find((item) => item.kind === "hook");
    expect(step?.status).toBe("failed");
    expect(step?.error?.message).toBe("the handler broke");
    expect(afterStep?.error?.message).toBe("the hook broke");
    expect(view?.attempts[0]?.error).toBeUndefined();
  });

  it("keeps a scenario failure no item shows as the attempt's own, and does not repeat one an item shows", async () => {
    const stray = failure("it fell over between steps");
    const script = new Script(pickle());
    script
      .scenarioStarted()
      .step(0)
      .step(1)
      .scenarioCompleted({ status: "failed", error: stray, outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.error?.message).toBe("it fell over between steps");

    const own = failure("the step broke");
    const wrapped = Object.assign(new Error(own.message), { name: "GherkinStepError", cause: own });
    const again = new Script(pickle());
    again
      .scenarioStarted()
      .step(0, { status: "failed", error: own })
      .skipped(1)
      .scenarioCompleted({ status: "failed", error: wrapped, outcome: { status: "failed", attempts: 1 } });
    const [second] = await reduce(again.events);
    expect(second?.attempts[0]?.error).toBeUndefined();
  });
});

describe("createScenarioViews: secrets in places", () => {
  it("masks the files of locations too, not only the text of frames", async () => {
    const secretFile = join(CAFE, "src", "secret-dir", "orders.steps.ts");
    const error = new Error("boom");
    error.stack = `Error: boom\n    at run (${secretFile}:9:2)`;
    const pickle = picklesOf("features/secret-dir/a.feature", "Feature: F\n\n  Scenario: S\n    Given a\n")[0];
    if (!pickle) {
      throw new Error("no pickle");
    }
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0, { status: "failed", error, definitionId: "d" })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce(script.events, {
      redact: (text) => text.replace(/secret-dir/g, "***"),
      definitions: () => ({ file: secretFile, line: 3 }),
      isFrameworkFile: () => false,
    });
    const item = view?.attempts[0]?.items[0];
    expect(item?.error?.location?.file).toBe("src/***/orders.steps.ts");
    expect(item?.error?.frames[0]?.location?.file).toBe("src/***/orders.steps.ts");
    expect(item?.location?.file).toBe("features/***/a.feature");
    expect(item?.definition?.file).toBe("src/***/orders.steps.ts");
    expect(view?.feature.uri).toBe("features/***/a.feature");
    expect(JSON.stringify(view)).not.toContain("secret-dir");
  });
});

describe("createScenarioViews: every string a view exposes is masked", () => {
  const SECRET = "hunter2";
  const mask = (text: string): string => text.split(SECRET).join("***");
  const SOURCE = [
    `Feature: ${SECRET} feature`,
    "",
    `  @${SECRET}tag`,
    `  Rule: ${SECRET} rule`,
    "",
    `    Scenario Outline: ${SECRET} <${SECRET}col>`,
    `      Given ${SECRET} step <${SECRET}col>`,
    "",
    "      Examples:",
    `        | ${SECRET}col |`,
    `        | ${SECRET}val |`,
    "",
  ].join("\n");

  /** Strings that say which of a fixed set a thing is, so no secret can be in them. */
  const FIXED = new Set(["status", "state", "level", "source", "kind", "hook", "origin", "code"]);

  function leaves(value: unknown, path: string[] = []): Array<{ path: string[]; text: string }> {
    if (typeof value === "string") {
      return [{ path, text: value }];
    }
    if (Array.isArray(value)) {
      return value.flatMap((entry, index) => leaves(entry, [...path, String(index)]));
    }
    if (typeof value === "object" && value !== null) {
      return Object.entries(value).flatMap(([key, entry]) => leaves(entry, [...path, key]));
    }
    return [];
  }

  async function exposed() {
    const feature = parseGherkin(SOURCE);
    feature.uri = `features/${SECRET}/a.feature`;
    const pickle = generatePickles(feature)[0];
    const rule = feature.elements[0];
    const outline = rule && "elements" in rule ? rule.elements[0] : undefined;
    if (!pickle || !outline || !("exampleGroups" in outline)) {
      throw new Error("the feature is not what the test expects");
    }
    // Words as written in the file: the pickle carries them, so the view must mask them too.
    pickle.feature.keyword = `Feature ${SECRET}`;
    if (pickle.rule) {
      pickle.rule.keyword = `Rule ${SECRET}`;
    }
    pickle.scenario.keyword = `Outline ${SECRET}`;
    outline.keyword = `Outline ${SECRET}`;
    pickle.steps.forEach((step) => {
      step.keyword = `Given ${SECRET} `;
    });
    const group = outline.exampleGroups[0];
    if (!group) {
      throw new Error("no examples");
    }
    const error = Object.assign(new Error(`the ${SECRET} broke`), { name: `${SECRET}Error`, code: "AM1234" });
    error.stack = `${error.name}: ${error.message}\n    at ${SECRET}Fn (${join(CAFE, SECRET, "steps.ts")}:3:4)`;
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .hook("beforeScenario", {
        hookId: "h",
        name: `${SECRET} hook`,
        source: `${join(CAFE, SECRET, "hooks.ts")}:2:1`,
        during: () => {
          script.attach(`log ${SECRET}`, "text/x.cucumber.log+plain", { hook: { kind: "beforeScenario", hookId: "h" } });
        },
      })
      .step(0, { status: "failed", error, definitionId: "d" }, () => {
        script.attach(`log ${SECRET}`, "text/x.cucumber.log+plain", { step: 0 });
        script.attach("{}", `text/plain; profile=${SECRET}`, { step: 0, name: `${SECRET} name`, fileName: `${SECRET}.txt` });
      })
      .scenarioCompleted({
        status: "failed",
        reason: `${SECRET} reason` as never,
        outcome: {
          status: "failed",
          attempts: 1,
          quarantine: { state: "held", reason: `${SECRET} why`, owner: `${SECRET} owner`, since: `${SECRET}`, issue: `${SECRET}-1` },
        },
      });
    const outcome = { status: "failed" as const, attempts: 1 };
    const events: TestEvent[] = [
      { type: "example.started", feature: pickle.feature, scenarioOutline: outline, example: group, pickle, id: "x1", timestamp: 1 },
      ...script.events,
      { type: "example.completed", feature: pickle.feature, scenarioOutline: outline, example: group, pickle, id: "x2", timestamp: 99, metadata: { status: "failed", outcome: (script.events.at(-1) as { metadata?: { outcome?: typeof outcome } }).metadata?.outcome ?? outcome } },
    ];
    const [view] = await reduce(events, {
      redact: mask,
      definitions: () => ({ file: join(CAFE, SECRET, "steps.ts"), line: 1 }),
      isFrameworkFile: () => false,
    });
    return { view, events };
  }

  it("leaves no trace of a secret in a view built from events that are full of it", async () => {
    const { view, events } = await exposed();
    // The events really do carry it, in the places the view reads.
    expect(JSON.stringify(events, (_, value: unknown) => (typeof value === "function" ? undefined : value))).toContain(SECRET);
    expect(view).toBeDefined();
    expect(JSON.stringify(view)).not.toContain(SECRET);
  });

  it("masks every string field: each one is either a fixed word or carries the mask", async () => {
    const { view } = await exposed();
    const unmasked = leaves(view)
      .filter(({ path }) => !FIXED.has(path[path.length - 1] ?? ""))
      // The word the view itself writes for a row of an outline, not one read from an event.
      .filter(({ path, text }) => !(path.join(".") === "keyword" && text === "Example"))
      .filter(({ text }) => !text.includes("***"))
      .map(({ path, text }) => `${path.join(".")}=${text}`);
    expect(unmasked).toEqual([]);
  });
});

describe("createScenarioViews: events without a step index", () => {
  it("gives one item for each step, with no duplicate for a step that completed", async () => {
    const pickle = picklesOf(
      "features/a.feature",
      "Feature: F\n\n  Scenario: S\n    Given a\n    And a\n    When b\n    Then c\n"
    )[0];
    if (!pickle) {
      throw new Error("no pickle");
    }
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0)
      .step(1)
      .step(2, { status: "failed", error: failure("no") })
      .skipped(3)
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const withoutIndex = script.events.map((event) => {
      if ((event.type === "step.started" || event.type === "step.completed") && event.metadata) {
        const { index: _index, ...rest } = event.metadata;
        return { ...event, metadata: rest };
      }
      return event;
    });
    const [view] = await reduce(withoutIndex);
    expect(view?.attempts[0]?.items.map((item) => [item.text, item.status])).toEqual([
      ["a", "passed"],
      ["a", "passed"],
      ["b", "failed"],
      ["c", "skipped"],
    ]);
  });

  it("still lists a step that never ran when the events carry no index", async () => {
    const pickle = picklesOf("features/a.feature", "Feature: F\n\n  Scenario: S\n    Given a\n    And a\n    When b\n")[0];
    if (!pickle) {
      throw new Error("no pickle");
    }
    const script = new Script(pickle);
    script
      .scenarioStarted()
      .step(0, { status: "failed", error: failure("no") })
      .scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const withoutIndex = script.events.map((event) => {
      if ((event.type === "step.started" || event.type === "step.completed") && event.metadata) {
        const { index: _index, ...rest } = event.metadata;
        return { ...event, metadata: rest };
      }
      return event;
    });
    const [view] = await reduce(withoutIndex);
    expect(view?.attempts[0]?.items.map((item) => [item.text, item.status])).toEqual([
      ["a", "failed"],
      ["a", "skipped"],
      ["b", "skipped"],
    ]);
  });
});

describe("the view module", () => {
  it("imports nothing from Node, so a report that runs where Node does not can load it", () => {
    const folder = join(dirname(fileURLToPath(import.meta.url)), "..");
    const sources = readdirSync(folder).filter((name) => name.endsWith(".ts"));
    expect(sources.length).toBeGreaterThan(0);
    for (const name of sources) {
      const text = readFileSync(join(folder, name), "utf8");
      // Type imports are erased; a runtime import of Node, or of a package that reaches Node, is not.
      const runtimeImports = [...text.matchAll(/^import (?!type\b)[^;]*from "([^"]+)";/gms)].map((match) => match[1]);
      expect(runtimeImports.filter((from) => from?.startsWith("node:") || from === "@autometa/env" || from === "@autometa/errors")).toEqual([]);
    }
  });
});
