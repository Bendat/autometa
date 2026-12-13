import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { sharedState } from "@autometa/errors";
import {
  readLogEntry,
  registerTestListener,
  resetEventBus,
  type AttachmentEvent,
  type LogEntry,
} from "@autometa/events";
import type {
  SimplePickle,
  SimplePickleFeatureRef,
  SimplePickleScenarioRef,
  SimplePickleStep,
} from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScopeNode, ScenarioSummary, StepDefinition } from "@autometa/scopes";

import { runWithAttachmentContext } from "../attachments";
import {
  CONSOLE_ENV_VAR,
  captureConsoleFor,
  installConsoleCapture,
  isConsoleCaptured,
  releaseConsoleCapture,
  resolveConsoleMode,
} from "../console-capture";
import { runScenarioExecution } from "../scenario-runner";
import { ScopeLifecycle } from "../scope-lifecycle";
import type { ScenarioRunContext } from "../scope-lifecycle";
import { createExecution } from "./lifecycle-fixtures";

const featureRef: SimplePickleFeatureRef = { id: "f", name: "Feature", location: { line: 1, column: 1 }, tags: [], comments: [] };
const scenarioRef: SimplePickleScenarioRef = {
  id: "s",
  name: "Scenario",
  location: { line: 2, column: 1 },
  tags: [],
  comments: [],
  type: "scenario",
};
const pickleOf = (texts: readonly string[]): SimplePickle => ({
  id: "p",
  name: "Scenario",
  language: "en",
  uri: "feature.feature",
  tags: [],
  feature: featureRef,
  scenario: scenarioRef,
  steps: texts.map(
    (text, i): SimplePickleStep => ({
      id: `gs-${i}`,
      text,
      keyword: "Given ",
      keywordType: "given",
      type: "context",
      location: { line: 3 + i, column: 1 },
      comments: [],
      astNodeIds: [`gs-${i}`],
      scenario: scenarioRef,
      feature: featureRef,
      tags: [],
      language: "en",
      uri: "feature.feature",
    })
  ),
});

const scope = (kind: ScopeNode<unknown>["kind"]): ScopeNode<unknown> => ({
  id: `${kind}-id`,
  kind,
  name: kind,
  mode: "default",
  tags: [],
  pending: false,
  steps: [],
  hooks: [],
  children: [],
});

/** One scenario whose steps are `handlers`, run the way the executor runs one, with the events a host would hear. */
const scenarioOf = (handlers: Record<string, () => unknown>) => {
  const texts = Object.keys(handlers);
  const pickle = pickleOf(texts);
  const featureScope = scope("feature");
  const scenarioScope = scope("scenario");
  const execution = {
    id: "e",
    type: "scenario",
    name: "Scenario",
    keyword: "Scenario",
    qualifiedName: "Feature Scenario",
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: {
      type: "feature",
      name: "Feature",
      keyword: "Feature",
      feature: {} as never,
      scope: featureScope,
      scenarios: [],
      scenarioOutlines: [],
      rules: [],
      background: undefined,
      listExecutables: () => [],
    } as FeatureNode<unknown>,
    scope: scenarioScope,
    summary: { id: "sum", scenario: scenarioScope, feature: featureScope, ancestors: [], steps: [] } as ScenarioSummary<unknown>,
    gherkin: {} as never,
    gherkinSteps: texts.map((text, i) => ({ id: `gs-${i}`, text, keyword: "Given " })) as never,
    steps: texts.map((text, i) => ({
      id: `def-${i}`,
      keyword: "Given",
      expression: text,
      handler: handlers[text],
      options: { tags: [], mode: "default" },
    })) as unknown as StepDefinition<unknown>[],
    ancestors: [],
    result: { status: "pending" },
    markPassed: vi.fn(),
    markFailed: vi.fn(),
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
    rule: undefined,
    outline: undefined,
  } as unknown as ScenarioExecution<unknown>;
  const context: ScenarioRunContext<unknown> = {
    world: {},
    parameterRegistry: undefined,
    beforeStepHooks: [],
    afterStepHooks: [],
    events: { pickle },
    invokeHooks: vi.fn(async () => undefined),
  };
  return { execution, context, pickle };
};

const entryOf = (event: AttachmentEvent): LogEntry | undefined => readLogEntry({ mediaType: event.mediaType, body: event.body });

describe("the captured console", () => {
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let original: { log: Console["log"]; warn: Console["warn"] };

  beforeEach(() => {
    resetEventBus();
    original = { log: console.log, warn: console.warn };
    log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    releaseConsoleCapture();
    vi.restoreAllMocks();
    resetEventBus();
    // Nothing a test installed outlives it.
    expect(console.log).toBe(original.log);
  });

  it("turns console.log in a step into one entry of that step, before the step completes, and does not write it", async () => {
    installConsoleCapture();
    const order: string[] = [];
    const entries: LogEntry[] = [];
    registerTestListener({
      onStepStarted: ({ event }) => void order.push(`started:${event.step.text}`),
      onAttachment: ({ event }) => {
        const entry = entryOf(event);
        if (entry) {
          entries.push(entry);
        }
        order.push(`entry:${event.step?.text}:${event.mediaType}`);
      },
      onStepCompleted: ({ event }) => void order.push(`completed:${event.step.text}`),
    });
    const { execution, context } = scenarioOf({
      "the order was accepted": () => {
        console.log("placed order", 201);
      },
      "nothing is written": () => undefined,
    });
    await runScenarioExecution(execution, context);

    expect(order).toEqual([
      "started:the order was accepted",
      "entry:the order was accepted:text/x.cucumber.log+plain;source=console",
      "completed:the order was accepted",
      "started:nothing is written",
      "completed:nothing is written",
    ]);
    expect(entries).toEqual([{ level: "info", source: "console", text: "placed order 201" }]);
    expect(log).not.toHaveBeenCalled();
  });

  it("gives each method its level: log and info are info, debug, warn and error their own", async () => {
    installConsoleCapture();
    const entries: LogEntry[] = [];
    registerTestListener({ onAttachment: ({ event }) => void entries.push(entryOf(event) as LogEntry) });
    const { execution, context } = scenarioOf({
      "a step that writes": () => {
        console.log("a");
        console.info("b");
        console.debug("c");
        console.warn("d %s", "e");
        console.error(new Error("boom").message, { code: 7 });
      },
    });
    await runScenarioExecution(execution, context);
    expect(entries).toEqual([
      { level: "info", source: "console", text: "a" },
      { level: "info", source: "console", text: "b" },
      { level: "debug", source: "console", text: "c" },
      { level: "warn", source: "console", text: "d e" },
      { level: "error", source: "console", text: "boom { code: 7 }" },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("waits for entries that a listener holds, so the step does not complete before they are delivered", async () => {
    installConsoleCapture();
    const order: string[] = [];
    registerTestListener({
      onAttachment: async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        order.push("entry delivered");
      },
      onStepCompleted: () => void order.push("completed"),
    });
    const { execution, context } = scenarioOf({
      "a step that writes and returns": () => {
        console.log("late");
        // Returns at once: console.log has nothing to await.
      },
    });
    await runScenarioExecution(execution, context);
    expect(order).toEqual(["entry delivered", "completed"]);
  });

  it("masks a secret in what it records, with the redactor `@autometa/env` publishes", async () => {
    // The executor does not import `env`: it reads the redactor that `env` publishes, as `http` reads the executor's attach.
    const published = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/test");
    const before = published.read();
    published.set({ redact: (text) => text.split("hunter2-pin-value").join("‹CONSOLE_PIN›") });
    try {
      installConsoleCapture();
      const entries: LogEntry[] = [];
      registerTestListener({ onAttachment: ({ event }) => void entries.push(entryOf(event) as LogEntry) });
      const { execution, context } = scenarioOf({
        "a step that leaks": () => {
          console.log("pin=%s", "hunter2-pin-value", { pin: "hunter2-pin-value" });
        },
      });
      await runScenarioExecution(execution, context);
      expect(entries.map((entry) => entry.text)).toEqual(["pin=‹CONSOLE_PIN› { pin: '‹CONSOLE_PIN›' }"]);
    } finally {
      if (before) {
        published.set(before);
      } else {
        published.clear();
      }
    }
  });

  it("calls the real console outside a step", () => {
    installConsoleCapture();
    console.log("while files load");
    expect(log).toHaveBeenCalledWith("while files load");
  });

  it("calls the real console in a hook that belongs to no scenario", async () => {
    installConsoleCapture();
    const seen: AttachmentEvent[] = [];
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
    const scopes = createScopes<unknown>();
    scopes.beforeScenario(() => {
      console.log("in a hook without a pickle");
    });
    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected a scenario");
    }
    const execution = createExecution(summary);
    await lifecycle.runScenario(execution, lifecycle.collectScenarioHooks(execution), async () => undefined);
    expect(seen).toEqual([]);
    expect(log).toHaveBeenCalledWith("in a hook without a pickle");
  });

  it("makes an entry of a hook that belongs to a scenario, before the hook completes", async () => {
    installConsoleCapture();
    const order: string[] = [];
    registerTestListener({
      onAttachment: ({ event }) => void order.push(`entry:${event.hook ? "hook" : "step"}:${entryOf(event)?.text}`),
      onHookCompleted: () => void order.push("hook completed"),
    });
    const scopes = createScopes<unknown>();
    scopes.beforeScenario(() => {
      console.warn("seeding");
    });
    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected a scenario");
    }
    const execution = createExecution(summary);
    await lifecycle.runScenario(execution, lifecycle.collectScenarioHooks(execution), async () => undefined, {
      events: { pickle: pickleOf([]) },
    });
    expect(order).toEqual(["entry:hook:seeding", "hook completed"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not capture what a step does after it ended", async () => {
    installConsoleCapture();
    const seen: AttachmentEvent[] = [];
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
    let late!: () => void;
    const { execution, context } = scenarioOf({
      "a step that leaves a timer": () => {
        late = () => console.log("too late");
      },
    });
    await runScenarioExecution(execution, context);
    late();
    expect(seen).toEqual([]);
    expect(log).toHaveBeenCalledWith("too late");
  });

  it("does not turn a listener's own console output into entries, and does not loop", async () => {
    installConsoleCapture();
    const seen: string[] = [];
    registerTestListener({
      onAttachment: ({ event }) => {
        seen.push(entryOf(event)?.text ?? "?");
        console.log("heard", entryOf(event)?.text);
      },
    });
    const { execution, context } = scenarioOf({
      "a step that writes": () => {
        console.log("once");
      },
    });
    await runScenarioExecution(execution, context);
    expect(seen).toEqual(["once"]);
    expect(log).toHaveBeenCalledWith("heard", "once");
  });

  it("falls back to the console for a value whose formatting throws", () => {
    installConsoleCapture();
    const pickle = pickleOf(["a step"]);
    const hostile = {
      [inspect.custom](): never {
        throw new Error("no");
      },
    };
    runWithAttachmentContext({ pickle }, () => {
      expect(() => console.log(hostile)).not.toThrow();
    });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("patches once, however many times it is installed or how many copies of the executor ask", () => {
    installConsoleCapture();
    const first = console.log;
    installConsoleCapture();
    expect(console.log).toBe(first);
    expect(sharedState("@autometa/executor/console-capture", 1, "@autometa/test").read()).toBeDefined();
    expect(isConsoleCaptured()).toBe(true);
  });

  it("is put back by release, and a method someone replaced since is left to them", () => {
    installConsoleCapture();
    expect(console.log).not.toBe(original.log);
    const theirs = vi.fn();
    console.warn = theirs as unknown as Console["warn"];
    releaseConsoleCapture();
    expect(isConsoleCaptured()).toBe(false);
    // `log` was patched by us and is the spy again; `warn` is what the other party set.
    expect(console.log).not.toHaveProperty("capture");
    expect(console.warn).toBe(theirs);
    console.warn = original.warn;
  });

  it("leaves dir, table, group and trace alone", () => {
    const before = [console.dir, console.table, console.group, console.groupEnd, console.trace];
    installConsoleCapture();
    expect([console.dir, console.table, console.group, console.groupEnd, console.trace]).toEqual(before);
  });
});

describe("what a run does with the console", () => {
  const config = (console?: "capture" | "inherit"): ExecutorConfig =>
    ({ runner: "vitest", roots: { features: [], steps: [] }, ...(console ? { test: { console } } : {}) }) as ExecutorConfig;

  afterEach(() => releaseConsoleCapture());

  it("captures by default, and `test.console: inherit` leaves it", () => {
    expect(resolveConsoleMode(config(), {})).toBe("capture");
    expect(resolveConsoleMode(config("capture"), {})).toBe("capture");
    expect(resolveConsoleMode(config("inherit"), {})).toBe("inherit");
  });

  it(`${CONSOLE_ENV_VAR}=inherit overrides the config for one run, and capture does the opposite`, () => {
    expect(resolveConsoleMode(config("capture"), { [CONSOLE_ENV_VAR]: "inherit" })).toBe("inherit");
    expect(resolveConsoleMode(config("inherit"), { [CONSOLE_ENV_VAR]: "capture" })).toBe("capture");
    expect(resolveConsoleMode(config("inherit"), { [CONSOLE_ENV_VAR]: "" })).toBe("inherit");
    expect(resolveConsoleMode(config(), { [CONSOLE_ENV_VAR]: " INHERIT " })).toBe("inherit");
  });

  it("patches only when the runtime owns the console and the mode is capture", () => {
    expect(captureConsoleFor({}, config(), {})).toBe(false);
    expect(isConsoleCaptured()).toBe(false);
    expect(captureConsoleFor({ ownsConsole: false }, config(), {})).toBe(false);
    expect(captureConsoleFor({ ownsConsole: true }, config("inherit"), {})).toBe(false);
    expect(captureConsoleFor({ ownsConsole: true }, config(), { [CONSOLE_ENV_VAR]: "inherit" })).toBe(false);
    expect(isConsoleCaptured()).toBe(false);
    expect(captureConsoleFor({ ownsConsole: true }, config(), {})).toBe(true);
    expect(isConsoleCaptured()).toBe(true);
  });
});
