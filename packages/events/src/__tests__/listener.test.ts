import { describe, expect, it } from "vitest";

import type {
  SimplePickle,
  SimplePickleFeatureRef,
  SimplePickleScenarioRef,
  SimplePickleStep,
} from "@autometa/gherkin";
import { createContainer, createToken } from "@autometa/injection";

import { EventDispatcher } from "../dispatcher.js";
import { EventEmitter } from "../emitter.js";
import { registerTestListener } from "../listener.js";

describe("registerTestListener", () => {
  it("invokes onEvent and type-specific handlers", async () => {
    const dispatcher = new EventDispatcher();
    const emitter = new EventEmitter(dispatcher, {
      createId: () => "event-id",
      now: () => 123,
    });

    const feature: SimplePickleFeatureRef = {
      id: "feature-1",
      name: "Feature",
      location: { line: 1, column: 1 },
      tags: [],
      comments: [],
    };

    const scenario: SimplePickleScenarioRef = {
      id: "scenario-1",
      name: "Scenario",
      location: { line: 2, column: 1 },
      tags: [],
      comments: [],
      type: "scenario",
    };

    const pickle: SimplePickle = {
      id: "pickle-1",
      name: scenario.name,
      language: "en",
      steps: [],
      tags: [],
      uri: "feature.feature",
      feature,
      scenario,
    };

    const calls: string[] = [];
    const unsubscribe = registerTestListener({
      onEvent({ event }) {
        calls.push(`event:${event.type}`);
      },
      onScenarioStarted({ event }) {
        calls.push(`scenario:${event.scenario.id}`);
      },
    }, { dispatcher });

    await emitter.scenarioStarted({ feature, scenario, pickle });

    unsubscribe();
    await emitter.scenarioStarted({ feature, scenario, pickle });

    expect(calls).toEqual([
      "event:scenario.started",
      "scenario:scenario-1",
    ]);
  });

  it("passes tags and resolve() through to listener callbacks", async () => {
    const container = createContainer();
    const MESSAGE = createToken<string>("@autometa/events/test/message");
    container.registerValue(MESSAGE, "hello");

    const dispatcher = new EventDispatcher(container);
    const emitter = new EventEmitter(dispatcher, {
      createId: () => "event-id",
      now: () => 123,
    });

    const feature: SimplePickleFeatureRef = {
      id: "feature-1",
      name: "Feature",
      location: { line: 1, column: 1 },
      tags: [],
      comments: [],
    };

    const scenario: SimplePickleScenarioRef = {
      id: "scenario-1",
      name: "Scenario",
      location: { line: 2, column: 1 },
      tags: [],
      comments: [],
      type: "scenario",
    };

    const pickle: SimplePickle = {
      id: "pickle-1",
      name: scenario.name,
      language: "en",
      steps: [],
      tags: [],
      uri: "feature.feature",
      feature,
      scenario,
    };

    const received: Array<{ kind: string; tags: string[]; resolved: string }> = [];
    const unsubscribe = registerTestListener(
      {
        onEvent({ event, tags, resolve }) {
          received.push({ kind: `event:${event.type}`, tags, resolved: resolve(MESSAGE) });
        },
        onScenarioStarted({ tags, resolve }) {
          received.push({ kind: "scenario.started", tags, resolved: resolve(MESSAGE) });
        },
      },
      { dispatcher }
    );

    await emitter.scenarioStarted({ feature, scenario, pickle, tags: ["@smoke", "billing"] });

    unsubscribe();
    await emitter.scenarioStarted({ feature, scenario, pickle, tags: ["@ignored"] });

    expect(received).toEqual([
      { kind: "event:scenario.started", tags: ["@smoke", "billing"], resolved: "hello" },
      { kind: "scenario.started", tags: ["@smoke", "billing"], resolved: "hello" },
    ]);
  });

  it("delivers typed step and scenario metadata to handlers", async () => {
    const dispatcher = new EventDispatcher();
    const emitter = new EventEmitter(dispatcher, {
      createId: () => "event-id",
      now: () => 1,
    });
    const feature: SimplePickleFeatureRef = {
      id: "feature-1",
      name: "Feature",
      location: { line: 1, column: 1 },
      tags: [],
      comments: [],
    };
    const scenario: SimplePickleScenarioRef = {
      id: "scenario-1",
      name: "Scenario",
      location: { line: 2, column: 1 },
      tags: [],
      comments: [],
      type: "scenario",
    };
    const step = {
      id: "step-1",
      text: "I have 2 apples",
      keyword: "Given ",
    } as unknown as SimplePickleStep;
    const pickle: SimplePickle = {
      id: "pickle-1",
      name: scenario.name,
      language: "en",
      steps: [step],
      tags: [],
      uri: "feature.feature",
      feature,
      scenario,
    };

    const error = new Error("boom");
    const received: unknown[] = [];
    const unsubscribe = registerTestListener(
      {
        onStepCompleted({ event }) {
          // Typed access: no casts required.
          const status: "passed" | "failed" | "skipped" | undefined =
            event.metadata?.status;
          const durationMs: number | undefined = event.metadata?.durationMs;
          const args: readonly unknown[] | undefined = event.metadata?.args;
          received.push({ status, durationMs, args, error: event.metadata?.error });
        },
        onScenarioCompleted({ event }) {
          const status = event.metadata?.status;
          const durationMs: number | undefined = event.metadata?.durationMs;
          received.push({ status, durationMs, error: event.metadata?.error });
        },
      },
      { dispatcher }
    );

    await emitter.stepCompleted({
      feature,
      scenario,
      pickle,
      step,
      metadata: { index: 0, status: "failed", durationMs: 4, args: [2], error },
    });
    await emitter.scenarioCompleted({
      feature,
      scenario,
      pickle,
      metadata: { status: "failed", durationMs: 9, error, result: { status: "failed" } },
    });
    unsubscribe();

    expect(received).toEqual([
      { status: "failed", durationMs: 4, args: [2], error },
      { status: "failed", durationMs: 9, error },
    ]);
  });

  it("still accepts arbitrary extra metadata keys", async () => {
    const dispatcher = new EventDispatcher();
    const emitter = new EventEmitter(dispatcher);
    const feature = { id: "f" } as unknown as SimplePickleFeatureRef;
    const scenario = { id: "s" } as unknown as SimplePickleScenarioRef;
    const pickle = { id: "p" } as unknown as SimplePickle;
    const seen: unknown[] = [];
    const unsubscribe = registerTestListener(
      {
        onScenarioCompleted({ event }) {
          seen.push(event.metadata?.custom);
        },
      },
      { dispatcher }
    );
    await emitter.scenarioCompleted({ feature, scenario, pickle, metadata: { custom: 1 } });
    unsubscribe();
    expect(seen).toEqual([1]);
  });

  it("calls handlers with the listener as this, without binding", async () => {
    const dispatcher = new EventDispatcher();
    const emitter = new EventEmitter(dispatcher, { createId: () => "id", now: () => 1 });
    const feature: SimplePickleFeatureRef = {
      id: "f",
      name: "F",
      location: { line: 1, column: 1 },
      tags: [],
    };

    class Collector {
      #seen: string[] = [];
      onEvent() {
        this.#seen.push("event");
      }
      onFeatureStarted() {
        this.#seen.push("started");
      }
      onFeatureCompleted() {
        this.#seen.push("completed");
      }
      get seen() {
        return this.#seen;
      }
    }
    const collector = new Collector();
    const unsubscribe = registerTestListener(collector, { dispatcher });
    await emitter.featureStarted({ feature });
    await emitter.featureCompleted({ feature });
    unsubscribe();

    expect(collector.seen).toEqual(["event", "started", "event", "completed"]);
  });

  it("still supports plain-object listeners", async () => {
    const dispatcher = new EventDispatcher();
    const emitter = new EventEmitter(dispatcher, { createId: () => "id", now: () => 1 });
    const feature: SimplePickleFeatureRef = {
      id: "f",
      name: "F",
      location: { line: 1, column: 1 },
      tags: [],
    };
    const names: string[] = [];
    const unsubscribe = registerTestListener(
      {
        onFeatureStarted({ event }) {
          names.push(event.feature.name);
        },
      },
      { dispatcher }
    );
    await emitter.featureStarted({ feature });
    unsubscribe();
    expect(names).toEqual(["F"]);
  });
});
