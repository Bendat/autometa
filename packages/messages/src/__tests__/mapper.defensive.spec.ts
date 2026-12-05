import { IdGenerator } from "@cucumber/messages";
import type { TestEvent } from "@autometa/events";
import { describe, expect, it } from "vitest";

import { MessagesMapper } from "../index.js";
import { META, kindsOf, mapRun } from "./fixtures.js";
import { Script, picklesOf } from "./script.js";

const SOURCE = `Feature: Ordering coffee
  Scenario: Order a single espresso
    Given the coffee bar is open
    When I order 1 espresso
`;
const URI = "features/ordering.feature";
const [pickle] = picklesOf(URI, SOURCE);
const other = picklesOf("features/other.feature", SOURCE.replace("single", "double"))[0]!;
const base = (n: number) => ({ id: `e${n}`, timestamp: 1_700_000_000_000 + n });

function mapper(): MessagesMapper {
  const m = new MessagesMapper({ readSource: () => SOURCE, newId: IdGenerator.incrementing() });
  m.start({ timestamp: 1_700_000_000_000, meta: META, features: [URI] });
  return m;
}

describe("events the mapper cannot place", () => {
  it("ignores a step that is not in its pickle, and a completion that never started", () => {
    const m = mapper();
    const foreignStep = other.steps[0]!;
    expect(
      m.handle({ type: "step.started", feature: pickle!.feature, scenario: pickle!.scenario, pickle: pickle!, step: foreignStep, ...base(1) })
    ).toEqual([]);
    expect(
      m.handle({ type: "step.completed", feature: pickle!.feature, scenario: pickle!.scenario, pickle: pickle!, step: pickle!.steps[0]!, metadata: { status: "passed" }, ...base(2) })
    ).toEqual([]);
  });

  it("ignores a hook that completes without starting, in a scenario or outside one", () => {
    const m = mapper();
    const scenarioHook = { kind: "beforeScenario" as const, pickle: pickle!, feature: pickle!.feature };
    expect(m.handle({ type: "hook.completed", hook: scenarioHook, pickle: pickle!, metadata: { hookId: "h" }, ...base(1) })).toEqual([]);
    expect(
      m.handle({ type: "hook.completed", hook: { kind: "afterFeature", feature: pickle!.feature }, metadata: { hookId: "h2" }, ...base(2) })
    ).toEqual([]);
  });

  it("drops an attachment that has no scenario and no hook", () => {
    const m = mapper();
    expect(
      m.handle({ type: "attachment", body: "x", encoding: "identity", mediaType: "text/plain", ...base(1) })
    ).toEqual([]);
  });

  it("puts an attachment on the scenario when its step or hook is not running", () => {
    const [scenarioPickle] = picklesOf(URI, SOURCE);
    const script = new Script(scenarioPickle!).featureStarted().scenarioStarted();
    script.attach("from a step that never started", "text/plain", { step: 0 });
    script.attach("from a hook that never started", "text/plain", { hook: { kind: "beforeScenario", hookId: "ghost" } });
    script.attach("outside a hook", "text/plain", { runLevelHook: true, hook: { kind: "beforeFeature", hookId: "ghost" } });
    script.step(0).step(1).scenarioCompleted({ status: "passed" });

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events: script.events });

    const attachments = envelopes.flatMap((e) => (e.attachment ? [e.attachment] : []));
    expect(attachments).toHaveLength(3);
    const onScenario = attachments.filter((a) => a.testCaseStartedId && !a.testStepId);
    expect(onScenario.map((a) => a.body)).toEqual(["from a step that never started", "from a hook that never started"]);
    expect(attachments.find((a) => a.testRunStartedId)?.body).toBe("outside a hook");
  });

  it("reuses the open scenario when it is started twice, and opens one for an unannounced step", () => {
    const m = mapper();
    const events: TestEvent[] = [
      { type: "scenario.started", feature: pickle!.feature, scenario: pickle!.scenario, pickle: pickle!, ...base(1) },
      { type: "scenario.started", feature: pickle!.feature, scenario: pickle!.scenario, pickle: pickle!, ...base(2) },
      { type: "step.started", feature: other.feature, scenario: other.scenario, pickle: other, step: other.steps[0]!, ...base(3) },
    ];
    events.forEach((event) => m.handle(event));
    const out = m.finish({ timestamp: 1_700_000_000_100, success: false });
    expect(kindsOf(out).filter((kind) => kind === "testCaseStarted")).toHaveLength(2);
  });

  it("writes a scenario that completes without having started", () => {
    const m = mapper();
    const out = m.handle({
      type: "scenario.completed",
      feature: pickle!.feature,
      scenario: pickle!.scenario,
      pickle: pickle!,
      metadata: { status: "skipped", reason: "tag-filter" },
      ...base(1),
    });
    expect(kindsOf(out)).toContain("testCaseFinished");
  });

  it("still writes a feature whose pickle carries no uri", () => {
    const m = mapper();
    const noUri = { ...pickle!, uri: undefined as unknown as string };
    expect(m.handle({ type: "feature.started", feature: { ...pickle!.feature, uri: undefined as unknown as string }, ...base(1) })).toEqual([]);
    const out = m.handle({ type: "scenario.started", feature: noUri.feature, scenario: noUri.scenario, pickle: { ...noUri, feature: { ...noUri.feature, uri: undefined as unknown as string } }, ...base(2) });
    expect(kindsOf(out)).toContain("pickle");
  });
});
