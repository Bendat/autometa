import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EventDispatcher, LISTENER_FAILED_WARNING_CODE } from "../dispatcher.js";
import { EventEmitter } from "../emitter.js";
import { registerTestListener } from "../listener.js";
import type { ErrorEvent, FeatureLifecycleEvent } from "../types.js";

const feature = {
  id: "feature-1",
  name: "Checkout",
  uri: "features/checkout.feature",
  location: { line: 1, column: 1 },
  tags: [],
  comments: [],
};

function setup() {
  const dispatcher = new EventDispatcher();
  const emitter = new EventEmitter(dispatcher, { createId: () => "id", now: () => 1 });
  return { dispatcher, emitter };
}

describe("listener isolation", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps running the other listeners when one throws", async () => {
    const { dispatcher, emitter } = setup();
    const calls: string[] = [];
    registerTestListener(
      {
        onFeatureStarted() {
          calls.push("first");
        },
      },
      { dispatcher }
    );
    registerTestListener(
      {
        onFeatureStarted() {
          calls.push("second");
          throw new Error("reporting is down");
        },
      },
      { dispatcher }
    );
    registerTestListener(
      {
        onFeatureStarted() {
          calls.push("third");
        },
      },
      { dispatcher }
    );

    await expect(emitter.featureStarted({ feature })).resolves.toBeUndefined();

    expect(calls).toEqual(["first", "second", "third"]);
  });

  it("isolates an async rejection", async () => {
    const { dispatcher, emitter } = setup();
    const calls: string[] = [];
    registerTestListener(
      {
        async onFeatureCompleted() {
          await Promise.resolve();
          throw new Error("post failed");
        },
      },
      { dispatcher }
    );
    registerTestListener(
      {
        onFeatureCompleted() {
          calls.push("after");
        },
      },
      { dispatcher }
    );

    await expect(emitter.featureCompleted({ feature })).resolves.toBeUndefined();

    expect(calls).toEqual(["after"]);
  });

  it("warns once per listener with its name, the event type and the message", async () => {
    const { dispatcher, emitter } = setup();

    class TestRailListener {
      onFeatureStarted() {
        throw new Error("401 from TestRail");
      }
      onFeatureCompleted() {
        throw new Error("401 again");
      }
    }
    registerTestListener(new TestRailListener(), { dispatcher });

    await emitter.featureStarted({ feature });
    await emitter.featureCompleted({ feature });
    await emitter.featureStarted({ feature });

    expect(warn).toHaveBeenCalledTimes(1);
    const [message, options] = warn.mock.calls[0] as [string, { code: string }];
    expect(options.code).toBe(LISTENER_FAILED_WARNING_CODE);
    expect(options.code).toBe("AUTOMETA_LISTENER_FAILED");
    expect(message).toContain("TestRailListener");
    expect(message).toContain('"feature.started"');
    expect(message).toContain("401 from TestRail");
    expect(message).toContain('feature "Checkout" (features/checkout.feature)');
  });

  it("warns separately for each listener and honours a provided name", async () => {
    const { dispatcher, emitter } = setup();
    registerTestListener(
      {
        onFeatureStarted() {
          throw new Error("one");
        },
      },
      { dispatcher, name: "dashboard" }
    );
    registerTestListener(
      {
        onFeatureStarted() {
          throw new Error("two");
        },
      },
      { dispatcher }
    );

    await emitter.featureStarted({ feature });
    await emitter.featureStarted({ feature });

    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]?.[0]).toContain("Listener dashboard threw");
    expect(warn.mock.calls[1]?.[0]).toContain("Listener anonymous listener threw");
  });

  it("warns once for a listener subscribed to several event types", async () => {
    const { dispatcher, emitter } = setup();
    registerTestListener(
      {
        onEvent() {
          throw new Error("catch-all failed");
        },
      },
      { dispatcher, name: "catch-all" }
    );

    await emitter.featureStarted({ feature });
    await emitter.featureCompleted({ feature });
    await emitter.ruleStarted({
      feature,
      rule: { id: "r", name: "Rule", location: { line: 2, column: 1 }, tags: [] },
    });

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("publishes an error event for each failure", async () => {
    const { dispatcher, emitter } = setup();
    const errors: ErrorEvent[] = [];
    registerTestListener(
      {
        onError({ event }) {
          errors.push(event);
        },
      },
      { dispatcher }
    );
    registerTestListener(
      {
        onFeatureStarted() {
          throw new Error("boom");
        },
      },
      { dispatcher, name: "flaky" }
    );

    await emitter.featureStarted({ feature });
    await emitter.featureStarted({ feature });

    expect(errors).toHaveLength(2);
    const [first] = errors;
    expect(first?.phase).toBe("runner");
    expect(first?.error).toEqual(new Error("boom"));
    expect(first?.feature?.name).toBe("Checkout");
    expect(first?.metadata).toMatchObject({
      source: "listener",
      listener: "flaky",
      eventType: "feature.started",
      code: "AUTOMETA_LISTENER_FAILED",
    });
  });

  it("does not loop when an onError listener fails", async () => {
    const { dispatcher, emitter } = setup();
    let onErrorCalls = 0;
    registerTestListener(
      {
        onError() {
          onErrorCalls += 1;
          throw new Error("onError failed too");
        },
      },
      { dispatcher, name: "error-reporter" }
    );
    registerTestListener(
      {
        onFeatureStarted() {
          throw new Error("boom");
        },
      },
      { dispatcher, name: "flaky" }
    );

    await emitter.featureStarted({ feature });

    expect(onErrorCalls).toBe(1);
    // One warning for each listener, none for the failure inside the error event.
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("does not publish a second error event for a failure while handling an error event", async () => {
    const { dispatcher, emitter } = setup();
    const seen: string[] = [];
    registerTestListener(
      {
        onEvent({ event }) {
          seen.push(event.type);
          if (event.type === "error") {
            throw new Error("catch-all failed on error");
          }
        },
      },
      { dispatcher }
    );

    await emitter.errorRaised({ error: new Error("genuine"), phase: "step" });

    expect(seen).toEqual(["error"]);
  });

  it("preserves subscriber order, including after a failure", async () => {
    const { dispatcher, emitter } = setup();
    const calls: string[] = [];
    for (const name of ["a", "b", "c", "d"]) {
      registerTestListener(
        {
          async onFeatureStarted() {
            calls.push(`${name}:start`);
            await Promise.resolve();
            if (name === "b") {
              throw new Error("b failed");
            }
            calls.push(`${name}:end`);
          },
        },
        { dispatcher }
      );
    }

    await emitter.featureStarted({ feature });

    expect(calls).toEqual(["a:start", "a:end", "b:start", "c:start", "c:end", "d:start", "d:end"]);
  });

  describe("strict", () => {
    it("propagates the error, as before, and stops later listeners", async () => {
      const { dispatcher, emitter } = setup();
      const calls: string[] = [];
      registerTestListener(
        {
          onFeatureStarted() {
            calls.push("asserting");
            throw new Error("assertion failed");
          },
        },
        { dispatcher, strict: true }
      );
      registerTestListener(
        {
          onFeatureStarted() {
            calls.push("after");
          },
        },
        { dispatcher }
      );

      await expect(emitter.featureStarted({ feature })).rejects.toThrow("assertion failed");

      expect(calls).toEqual(["asserting"]);
      expect(warn).not.toHaveBeenCalled();
    });

    it("only affects the listener that opted in", async () => {
      const { dispatcher, emitter } = setup();
      const calls: string[] = [];
      registerTestListener(
        {
          onFeatureStarted() {
            throw new Error("lenient failed");
          },
        },
        { dispatcher }
      );
      registerTestListener(
        {
          onFeatureStarted() {
            calls.push("strict ran");
          },
        },
        { dispatcher, strict: true }
      );

      await expect(emitter.featureStarted({ feature })).resolves.toBeUndefined();

      expect(calls).toEqual(["strict ran"]);
    });
  });

  describe("raw subscribe", () => {
    const event: FeatureLifecycleEvent = {
      type: "feature.started",
      id: "e",
      timestamp: 1,
      feature,
    };

    it("isolates a throwing subscriber and names it", async () => {
      const dispatcher = new EventDispatcher();
      const calls: string[] = [];
      dispatcher.subscribe<FeatureLifecycleEvent>("feature.started", function brokenSubscriber() {
        throw new Error("raw failure");
      });
      dispatcher.subscribe<FeatureLifecycleEvent>("feature.started", () => {
        calls.push("second");
      });

      await expect(dispatcher.dispatch(event)).resolves.toBeUndefined();

      expect(calls).toEqual(["second"]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain("Listener brokenSubscriber threw");
    });

    it("propagates with { strict: true }", async () => {
      const dispatcher = new EventDispatcher();
      dispatcher.subscribe<FeatureLifecycleEvent>(
        "feature.started",
        () => {
          throw new Error("raw strict");
        },
        { strict: true }
      );

      await expect(dispatcher.dispatch(event)).rejects.toThrow("raw strict");
    });

    it("uses a provided name", async () => {
      const dispatcher = new EventDispatcher();
      dispatcher.subscribe<FeatureLifecycleEvent>(
        "feature.started",
        () => {
          throw "not an Error";
        },
        { name: "metrics" }
      );

      await dispatcher.dispatch(event);

      expect(warn.mock.calls[0]?.[0]).toContain("Listener metrics threw");
      expect(warn.mock.calls[0]?.[0]).toContain("not an Error");
    });
  });

  describe("warning text", () => {
    function failingDispatcher(name: string) {
      const dispatcher = new EventDispatcher();
      dispatcher.subscribe(
        "scenario.started",
        () => {
          throw new Error("boom");
        },
        { name }
      );
      return dispatcher;
    }

    const scenario = { id: "s", name: "Pays by card" };
    const pickle = { id: "p", name: "Pays by card (pickle)" };

    it("names the scenario from the pickle and the feature", async () => {
      const dispatcher = failingDispatcher("a");
      const emitter = new EventEmitter(dispatcher, { createId: () => "id", now: () => 1 });

      await emitter.scenarioStarted({ feature, scenario, pickle } as never);

      expect(warn.mock.calls[0]?.[0]).toContain(
        'in scenario "Pays by card (pickle)" of feature "Checkout" (features/checkout.feature)'
      );
    });

    it("falls back to the scenario name when the pickle has none", async () => {
      const dispatcher = failingDispatcher("b");
      const emitter = new EventEmitter(dispatcher, { createId: () => "id", now: () => 1 });

      await emitter.scenarioStarted({
        feature: { ...feature, uri: undefined },
        scenario,
        pickle: {},
      } as never);

      const message = warn.mock.calls[0]?.[0] as string;
      expect(message).toContain('in scenario "Pays by card" of feature "Checkout":');
      expect(message).not.toContain("features/checkout.feature");
    });

    it("omits the location when the event names neither", async () => {
      const dispatcher = new EventDispatcher();
      dispatcher.subscribe(
        "feature.started",
        () => {
          throw new Error("boom");
        },
        { name: "c" }
      );

      await dispatcher.dispatch({
        type: "feature.started",
        id: "e",
        timestamp: 1,
        feature: { ...feature, name: "" },
      } as never);

      expect(warn.mock.calls[0]?.[0]).toContain('"feature.started": boom.');
    });

    it("falls back to console.warn when process.emitWarning is unavailable", async () => {
      vi.spyOn(process, "emitWarning", "get").mockReturnValue(
        undefined as unknown as typeof process.emitWarning
      );
      const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const dispatcher = new EventDispatcher();
      dispatcher.subscribe(
        "feature.started",
        () => {
          throw new Error("boom");
        },
        { name: "d" }
      );

      await dispatcher.dispatch({
        type: "feature.started",
        id: "e",
        timestamp: 1,
        feature,
      } as never);

      expect(consoleWarn).toHaveBeenCalledTimes(1);
      expect(consoleWarn.mock.calls[0]?.[0]).toMatch(/^AUTOMETA_LISTENER_FAILED: Listener d threw/);
    });
  });
});
