import { clearSecrets, redact, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it } from "vitest";

import {
  MessagesMapper,
  parseSourceReference,
  toTimestamp,
  type DefinitionCatalogue,
} from "../index.js";
import { META, kindsOf, mapRun } from "./fixtures.js";
import { Clock, Script, failure, picklesOf } from "./script.js";

const SOURCE = `Feature: Ordering coffee
  Scenario: Order a single espresso
    Given the coffee bar is open
    When I order 1 espresso
`;
const URI = "features/ordering.feature";

function passing(script: Script): Script {
  return script.scenarioStarted().step(0).step(1).scenarioCompleted({ status: "passed" });
}

describe("test cases and attempts", () => {
  it("writes the test case once and a new testCaseStarted for each attempt", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const clock = new Clock();
    const events = [
      ...new Script(pickle!, clock).featureStarted().scenarioStarted().step(0).step(1, { status: "failed", error: failure("timed out") }).scenarioCompleted({ status: "failed" }).events,
      ...passing(new Script(pickle!, clock)).events,
    ];

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    expect(envelopes.filter((e) => e.testCase)).toHaveLength(1);
    const started = envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted] : []));
    expect(started.map((s) => s.attempt)).toEqual([0, 1]);
    expect(new Set(started.map((s) => s.testCaseId)).size).toBe(1);
  });

  it("gives two outline rows with identical values two different Cucumber pickles", () => {
    const outline = `Feature: Rounds
  Scenario Outline: Order <n> espresso
    When I order <n> espresso

    Examples:
      | n |
      | 1 |
      | 1 |
`;
    const pickles = picklesOf("features/rounds.feature", outline);
    const clock = new Clock();
    const events = pickles.flatMap((pickle, index) => {
      const script = new Script(pickle, clock);
      if (index === 0) script.featureStarted();
      return script.scenarioStarted().step(0).scenarioCompleted({ status: "passed" }).events;
    });

    const envelopes = mapRun({ sources: { "features/rounds.feature": outline }, events });

    const pickleIds = envelopes.flatMap((e) => (e.testCase ? [e.testCase.pickleId] : []));
    expect(new Set(pickleIds).size).toBe(2);
  });

  it("matches a rule scenario and an outline row by the line of their scenario", () => {
    const text = `Feature: Rules
  Rule: Loyalty members get a discount
    Scenario: A member orders
      When I order 1 espresso

  Scenario: A guest orders
    When I order 1 espresso
`;
    const pickles = picklesOf("features/rules.feature", text);
    const clock = new Clock();
    const events = pickles.flatMap((pickle, index) => {
      const script = new Script(pickle, clock);
      if (index === 0) script.featureStarted();
      return script.scenarioStarted().step(0).scenarioCompleted({ status: "passed" }).events;
    });

    const envelopes = mapRun({ sources: { "features/rules.feature": text }, events });

    const cucumber = envelopes.flatMap((e) => (e.pickle ? [e.pickle] : []));
    const cases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    expect(cases.map((c) => cucumber.find((p) => p.id === c.pickleId)?.name)).toEqual([
      "A member orders",
      "A guest orders",
    ]);
  });
});

describe("a feature file that cannot be read", () => {
  it("warns once and writes a pickle built from the event, without a source or document", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const warnings: string[] = [];
    const events = passing(new Script(pickle!).featureStarted()).events;

    const envelopes = mapRun({
      sources: {},
      events,
      preload: false,
      mapper: { readSource: () => undefined, onWarning: (message) => warnings.push(message) },
    });

    expect(warnings).toEqual([expect.stringContaining(URI)]);
    expect(kindsOf(envelopes)).not.toContain("source");
    expect(kindsOf(envelopes)).not.toContain("gherkinDocument");
    const synthesized = envelopes.find((e) => e.pickle)?.pickle;
    expect(synthesized).toMatchObject({
      uri: URI,
      name: "Order a single espresso",
      steps: [{ text: "the coffee bar is open" }, { text: "I order 1 espresso" }],
    });
    expect(envelopes.find((e) => e.testCase)?.testCase?.pickleId).toBe(synthesized?.id);
  });

  it("loads a feature the first time an event mentions it when it was not preloaded", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const envelopes = mapRun({
      sources: { [URI]: SOURCE },
      events: passing(new Script(pickle!).featureStarted()).events,
      preload: false,
    });

    const kinds = kindsOf(envelopes);
    expect(kinds.indexOf("source")).toBeGreaterThan(kinds.indexOf("testRunStarted"));
    expect(kinds.indexOf("source")).toBeLessThan(kinds.indexOf("testCase"));
  });

  it("keeps a Gherkin parse error in the stream", () => {
    const broken = "Feature: Broken\n  Scenario: Fine\n    Given x\n  Feature: Nested\n";
    const mapper = new MessagesMapper({ readSource: () => broken });
    const out = mapper.addFeature("features/broken.feature");
    expect(kindsOf(out)).toContain("parseError");
  });
});

describe("log entries (D-134 item 8)", () => {
  it("writes each entry as one attachment beside its step, with the media type as it was made", () => {
    const text = `Feature: Logs
  Scenario: Levels
    Given a step that logs
`;
    const [pickle] = picklesOf("features/logs.feature", text);
    const script: Script = new Script(pickle!);
    const forms = [
      ["text/x.cucumber.log+plain", "log() at info"],
      ["text/x.cucumber.log+plain;level=warn", "log.warn()"],
      ["text/x.cucumber.log+plain;source=console", "console.log"],
      ["text/x.cucumber.log+plain;level=error;source=console", "console.error"],
    ] as const;
    script
      .featureStarted()
      .scenarioStarted()
      .step(0, {}, () => {
        for (const [mediaType, body] of forms) {
          script.attach(body, mediaType, { step: 0 });
        }
      })
      .scenarioCompleted({ status: "passed" });

    const envelopes = mapRun({ sources: { "features/logs.feature": text }, events: script.events, success: true });

    const attachments = envelopes.flatMap((e) => (e.attachment ? [e.attachment] : []));
    expect(attachments.map((a) => [a.mediaType, a.body, a.contentEncoding])).toEqual(
      forms.map(([mediaType, body]) => [mediaType, body, "IDENTITY"])
    );
    // Each sits on the test step the entry was made in.
    expect(new Set(attachments.map((a) => a.testStepId)).size).toBe(1);
    expect(attachments[0]?.testStepId).toBeDefined();
  });
});

describe("redaction", () => {
  afterEach(() => clearSecrets());

  it("masks secrets in the source, attachments, file names, errors and the run message", () => {
    registerSecrets({ API_KEY: "hunter2-key" });
    const text = `Feature: Login
  Scenario: Sign in
    When I sign in with the key "hunter2-key"
`;
    const [pickle] = picklesOf("features/login.feature", text);
    const script: Script = new Script(pickle!);
    script
      .featureStarted()
      .scenarioStarted()
      .step(0, { status: "failed", error: failure("rejected the key hunter2-key") }, () => {
        script.attach("Authorization: hunter2-key", "text/plain", { name: "request hunter2-key", step: 0 });
        script.attach("aHVudGVyMi1rZXk=", "text/plain", { encoding: "base64", step: 0 });
      })
      .scenarioCompleted({ status: "failed" });

    const envelopes = mapRun({
      sources: { "features/login.feature": text },
      events: script.events,
      success: false,
    });

    const written = envelopes.map((e) => JSON.stringify(e)).join("\n");
    expect(written).not.toContain("hunter2-key");
    expect(written).toContain("sign in with the key \\\"‹API_KEY›\\\"");
    const attachments = envelopes.flatMap((e) => (e.attachment ? [e.attachment] : []));
    expect(attachments[0]).toMatchObject({ body: "Authorization: ‹API_KEY›", fileName: "request ‹API_KEY›" });
    // "aHVudGVyMi1rZXk=" is the key in base64, and the bytes it holds are text: masked and written as base64.
    expect(Buffer.from(attachments[1]?.body ?? "", "base64").toString("utf8")).toBe("‹API_KEY›");
  });

  it("masks the text of a pickle built from the event, when the file cannot be read", () => {
    registerSecrets({ API_KEY: "hunter2-key" });
    const [pickle] = picklesOf(URI, SOURCE.split("espresso").join("hunter2-key"));
    const envelopes = mapRun({
      sources: {},
      preload: false,
      events: passing(new Script(pickle!).featureStarted()).events,
      mapper: { onWarning: () => undefined },
    });
    expect(JSON.stringify(envelopes)).not.toContain("hunter2-key");
    expect(envelopes.find((e) => e.pickle)?.pickle?.steps[1]?.text).toBe("I order 1 ‹API_KEY›");
  });

  it("leaves a value shorter than the redactor's minimum, and masks the longer of two overlapping secrets whole", () => {
    registerSecrets({ SHORT: "ab", LONG: "password-1234", LONGER: "password-1234-extra" });
    expect(redact("ab password-1234 password-1234-extra x")).toBe("ab ‹LONG› ‹LONGER› x");
  });
});

describe("the one redactor", () => {
  afterEach(() => clearSecrets());

  const run = (secretText: string) => {
    const text = `Feature: Login
  Scenario: Sign in
    When I sign in
`;
    const [pickle] = picklesOf("features/login.feature", text);
    const script: Script = new Script(pickle!);
    script
      .featureStarted()
      .scenarioStarted()
      .step(0, { status: "failed", error: failure(`rejected ${secretText}`) }, () => {
        script.attach(`pin=${secretText}`, "text/plain", { name: "pin", step: 0 });
        script.attach(Buffer.from(`pin=${secretText}`).toString("base64"), "application/octet-stream", { encoding: "base64", step: 0 });
        script.attach(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]).toString("base64"), "image/png", { encoding: "base64", step: 0 });
      })
      .scenarioCompleted({ status: "failed" });
    return mapRun({ sources: { "features/login.feature": text }, events: script.events, success: false });
  };

  it("masks a secret the env registered, in an error and in text and bytes attachments, with the env mask", () => {
    registerSecrets({ SIGN_IN_PIN: "hunter2-pin-value" });
    const envelopes = run("hunter2-pin-value");
    const written = envelopes.map((e) => JSON.stringify(e)).join("\n");
    expect(written).not.toContain("hunter2-pin-value");
    expect(written).not.toContain(Buffer.from("pin=hunter2-pin-value").toString("base64"));
    expect(written).not.toContain("***");
    const failed = envelopes.find((e) => e.testStepFinished?.testStepResult.status === "FAILED");
    expect(failed?.testStepFinished?.testStepResult.exception?.message).toBe("rejected ‹SIGN_IN_PIN›");
    const [text, bytes, image] = envelopes.flatMap((e) => (e.attachment ? [e.attachment] : []));
    expect(text?.body).toBe("pin=‹SIGN_IN_PIN›");
    expect(Buffer.from(bytes?.body ?? "", "base64").toString("utf8")).toBe("pin=‹SIGN_IN_PIN›");
    expect(bytes?.contentEncoding).toBe("BASE64");
    // Bytes that are not text cannot be searched, and are written as they are.
    expect(image?.body).toBe(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]).toString("base64"));
  });

  it("masks a secret in base64 bytes that are not valid UTF-8, and keeps a byte order mark", () => {
    registerSecrets({ SIGN_IN_PIN: "hunter2-pin-value" });
    const text = "Feature: Login\n  Scenario: Sign in\n    When I sign in\n";
    const [pickle] = picklesOf("features/login.feature", text);
    const script: Script = new Script(pickle!);
    const latin1 = Buffer.from("café pin=hunter2-pin-value", "latin1");
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("pin=hunter2-pin-value")]);
    script
      .featureStarted()
      .scenarioStarted()
      .step(0, {}, () => {
        script.attach(latin1.toString("base64"), "application/octet-stream", { encoding: "base64", step: 0 });
        script.attach(bom.toString("base64"), "application/octet-stream", { encoding: "base64", step: 0 });
      })
      .scenarioCompleted({ status: "passed" });
    const envelopes = mapRun({ sources: { "features/login.feature": text }, events: script.events });
    const [first, second] = envelopes.flatMap((e) => (e.attachment ? [e.attachment] : []));
    expect(Buffer.from(first?.body ?? "", "base64")).toEqual(Buffer.concat([Buffer.from("café pin=", "latin1"), Buffer.from("‹SIGN_IN_PIN›")]));
    expect(Buffer.from(second?.body ?? "", "base64")).toEqual(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("pin=‹SIGN_IN_PIN›")]));
  });

  it("writes everything as it was when no secret is registered", () => {
    const written = JSON.stringify(run("hunter2-pin-value"));
    expect(written).toContain("hunter2-pin-value");
  });
});

describe("limits", () => {
  it("cuts a very long error message and stack, and says how much", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const long = failure("x".repeat(100));
    long.stack = "y".repeat(200);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0, { status: "failed", error: long })
      .scenarioCompleted({ status: "failed" }).events;

    const envelopes = mapRun({
      sources: { [URI]: SOURCE },
      events,
      success: false,
      mapper: { maxMessageLength: 40, maxStackLength: 50 },
    });

    const result = envelopes.find((e) => e.testStepFinished?.testStepResult.status === "FAILED")?.testStepFinished?.testStepResult;
    expect(result?.exception?.message).toBe(`${"x".repeat(40)}\n[truncated 60 characters]`);
    expect(result?.exception?.stackTrace).toBe(`${"y".repeat(50)}\n[truncated 150 characters]`);
  });

  it("writes a failure without an Error as its text", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0, { status: "failed", error: "plain string" })
      .step(1, { status: "failed" })
      .scenarioCompleted({ status: "failed" }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events, success: false });

    const results = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult] : []));
    expect(results[0]).toMatchObject({ status: "FAILED", message: "plain string", exception: { type: "string" } });
    expect(results[1]).toEqual({ duration: { seconds: 0, nanos: 0 }, status: "FAILED" });
  });

  it("never lets a timestamp go backwards inside a test case", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const script = new Script(pickle!).featureStarted().scenarioStarted();
    // The step reports a duration longer than the time that passed between its events.
    script.step(0, { durationMs: 0 });
    const events = script.events.map((event) =>
      event.type === "step.completed" ? { ...event, metadata: { ...event.metadata, durationMs: 500 } } : event
    );
    events.push(...new Script(pickle!, script.clock).step(1).scenarioCompleted({ status: "passed" }).events);

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    const stamps = envelopes
      .filter((e) => e.testCaseStarted || e.testStepStarted || e.testStepFinished || e.testCaseFinished)
      .map((e) => {
        const value = (e.testCaseStarted ?? e.testStepStarted ?? e.testStepFinished ?? e.testCaseFinished)!;
        return value.timestamp.seconds * 1000 + value.timestamp.nanos / 1e6;
      });
    expect([...stamps].sort((a, b) => a - b)).toEqual(stamps);
  });
});

describe("run-level behaviour", () => {
  it("closes what is still open when the run ends", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const script = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .featureHook("beforeFeature", { hookId: "h" });
    // A started step and hook that never completed, as after an abort.
    script.events.push(
      { type: "hook.started", hook: { kind: "afterFeature", feature: pickle!.feature }, metadata: { hookId: "late" }, id: "x", timestamp: script.clock.tick() }
    );
    script.events.push(
      { type: "step.started", feature: pickle!.feature, scenario: pickle!.scenario, pickle: pickle!, step: pickle!.steps[1]!, metadata: { index: 1 }, id: "y", timestamp: script.clock.tick() }
    );

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events: script.events, success: false });

    const kinds = kindsOf(envelopes);
    expect(kinds.at(-1)).toBe("testRunFinished");
    expect(envelopes.filter((e) => e.testCaseFinished)).toHaveLength(1);
    const unknown = envelopes.flatMap((e) => [
      ...(e.testStepFinished ? [e.testStepFinished.testStepResult.status] : []),
      ...(e.testRunHookFinished ? [e.testRunHookFinished.result.status] : []),
    ]);
    expect(unknown).toContain("UNKNOWN");
  });

  it("ignores events after the run finished, and a second finish", () => {
    const mapper = new MessagesMapper({ readSource: () => undefined });
    mapper.start({ timestamp: 1, meta: META });
    expect(kindsOf(mapper.finish({ timestamp: 2, success: true, message: "done" }))).toEqual(["testRunFinished"]);
    expect(mapper.finish({ timestamp: 3, success: true })).toEqual([]);
    expect(mapper.handle({ type: "feature.started", feature: picklesOf(URI, SOURCE)[0]!.feature, id: "a", timestamp: 4 })).toEqual([]);
  });

  it("ignores events that have no Messages equivalent", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const mapper = new MessagesMapper({ readSource: () => SOURCE });
    mapper.start({ timestamp: 1, meta: META });
    expect(
      mapper.handle({ type: "error", error: new Error("x"), phase: "step", id: "a", timestamp: 2 })
    ).toEqual([]);
    expect(
      mapper.handle({ type: "rule.started", feature: pickle!.feature, rule: { id: "r", name: "R", location: { line: 1, column: 1 }, tags: [] }, id: "b", timestamp: 3 })
    ).toEqual([]);
  });

  it("uses a stable generated id for a hook that reports none", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const script = new Script(pickle!).featureStarted().scenarioStarted();
    const hookEvent = (type: "hook.started" | "hook.completed", id: string) => ({
      type,
      hook: { kind: "beforeScenario" as const, name: "warm up", source: "src/hooks.ts:7:3", feature: pickle!.feature, scenario: pickle!.scenario, pickle: pickle! },
      feature: pickle!.feature,
      scenario: pickle!.scenario,
      pickle: pickle!,
      id,
      timestamp: script.clock.tick(),
    });
    script.events.push(hookEvent("hook.started", "a"), hookEvent("hook.completed", "b"));
    script.step(0).step(1).scenarioCompleted({ status: "passed" });

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events: script.events });

    const hook = envelopes.find((e) => e.hook)?.hook;
    expect(hook).toMatchObject({ name: "warm up", sourceReference: { uri: "src/hooks.ts", location: { line: 7 } }, type: "BEFORE_TEST_CASE" });
    expect(envelopes.find((e) => e.testCase)?.testCase?.testSteps[0]?.hookId).toBe(hook?.id);
  });

  it("writes a RegExp step's pattern as /source/flags, typed REGULAR_EXPRESSION, and a text step's as its text", () => {
    const catalogue: DefinitionCatalogue = {
      steps: [
        { id: "d", expression: /^a (\w+) cup$/i, uri: "src/steps.ts", line: 3 },
        { id: "e", expression: "a {word} cup", uri: "src/steps.ts", line: 4 },
      ],
      hooks: [],
      parameterTypes: [],
    };
    const mapper = new MessagesMapper({ readSource: () => undefined, toUri: (path) => path });
    const patterns = mapper
      .start({ timestamp: 1, meta: META, catalogue })
      .flatMap((e) => (e.stepDefinition ? [e.stepDefinition.pattern] : []));
    expect(patterns).toEqual([
      { source: "/^a (\\w+) cup$/i", type: "REGULAR_EXPRESSION" },
      { source: "a {word} cup", type: "CUCUMBER_EXPRESSION" },
    ]);
  });

  it("rewrites definition and hook paths with toUri", () => {
    const catalogue: DefinitionCatalogue = {
      steps: [{ id: "d", expression: "x", uri: "/work/project/src/steps.ts", line: 3 }],
      hooks: [{ id: "h", kind: "beforeScenario", uri: "/work/project/src/hooks.ts", tagExpression: "@smoke" }],
      parameterTypes: [{ name: "money", regularExpressions: ["\\d+"], preferForRegularExpressionMatch: true, useForSnippets: false }],
    };
    const mapper = new MessagesMapper({ readSource: () => undefined, toUri: (path) => path.replace("/work/project/", "") });
    const out = mapper.start({ timestamp: 1, meta: META, catalogue });
    expect(out.find((e) => e.stepDefinition)?.stepDefinition?.sourceReference).toEqual({ uri: "src/steps.ts", location: { line: 3 } });
    expect(out.find((e) => e.hook)?.hook).toMatchObject({ sourceReference: { uri: "src/hooks.ts" }, tagExpression: "@smoke" });
    expect(out.find((e) => e.parameterType)?.parameterType).toMatchObject({ preferForRegularExpressionMatch: true, useForSnippets: false });
  });

  it("puts the worker id on every test case when asked to", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const envelopes = mapRun({
      sources: { [URI]: SOURCE },
      events: passing(new Script(pickle!).featureStarted()).events,
      mapper: { workerId: "worker-2" },
    });
    expect(envelopes.find((e) => e.testCaseStarted)?.testCaseStarted?.workerId).toBe("worker-2");
  });
});

describe("parseSourceReference", () => {
  it.each([
    ["src/hooks.ts:7:3", { uri: "src/hooks.ts", line: 7 }],
    ["C:\\work\\hooks.ts:12:5", { uri: "C:\\work\\hooks.ts", line: 12 }],
    ["src/hooks.ts:9", { uri: "src/hooks.ts", line: 9 }],
    ["src/hooks.ts", { uri: "src/hooks.ts" }],
    ["", undefined],
    [undefined, undefined],
  ])("reads %s", (input, expected) => {
    expect(parseSourceReference(input)).toEqual(expected);
  });
});

describe("toTimestamp", () => {
  it("splits fractional milliseconds into seconds and nanoseconds", () => {
    expect(toTimestamp(1_700_000_000_012.5)).toEqual({ seconds: 1_700_000_000, nanos: 12_500_000 });
    expect(toTimestamp(999.9999999)).toEqual({ seconds: 1, nanos: 0 });
  });
});
