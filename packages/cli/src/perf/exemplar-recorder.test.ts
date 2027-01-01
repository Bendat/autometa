/**
 * How a load holds an iteration while it runs, and what it keeps of it (design performance-mode PF22, PF23): the events
 * of one iteration per virtual user, dropped unless the iteration is kept, and a kept one as a masked scenario view.
 */
import { clearSecrets, registerSecrets } from "@autometa/env";
import { EventDispatcher, type TestEvent } from "@autometa/events";
import { afterEach, describe, expect, it } from "vitest";

import type { CompletedIteration } from "./driver";
import { ExemplarRecorder, boundedView, EXEMPLAR_VIEW_LIMITS } from "./exemplar-recorder";
import { createLoadRuntime, type IterationResult, type LoadScenario } from "./load-runtime";

const SECRET = "s3cr3t-till-code";

const step = { id: "s0", keyword: "When ", text: "I order a coffee", location: { line: 4, column: 5 } };

const pickleOf = () => ({
  id: "p1",
  name: "Order a coffee",
  uri: "features/cafe.feature",
  tags: [],
  steps: [step],
  feature: { keyword: "Feature", name: "Café", uri: "features/cafe.feature", tags: [] },
  scenario: { keyword: "Scenario", name: "Order a coffee", type: "scenario", location: { line: 3, column: 3 } },
});

/** The events one iteration of the scenario sends, as the executor does: a step that logs, attaches and may fail. */
const eventsOf = (logs: readonly string[], fail?: Error): TestEvent[] => {
  const pickle = pickleOf();
  const status = fail ? "failed" : "passed";
  return [
    { type: "scenario.started", pickle },
    { type: "step.started", pickle, step, metadata: { index: 0 } },
    ...logs.map((body) => ({ type: "attachment", pickle, step, mediaType: "text/x.cucumber.log+plain", body, encoding: "identity" })),
    {
      type: "attachment",
      pickle,
      step,
      mediaType: "application/vnd.autometa.http-exchange+json",
      body: JSON.stringify({ version: 1, template: "/orders", note: SECRET }),
      encoding: "identity",
    },
    { type: "step.completed", pickle, step, metadata: { index: 0, status, durationMs: 2, ...(fail ? { error: fail } : {}) } },
    {
      type: "scenario.completed",
      pickle,
      metadata: { status, durationMs: 3, ...(fail ? { error: fail } : {}), outcome: { status, attempts: 1 } },
    },
  ] as unknown as TestEvent[];
};

const loadOf = (dispatcher: EventDispatcher, events: () => TestEvent[], wait: () => Promise<void> = async () => undefined) => {
  const load = createLoadRuntime();
  load.runtime.suite("Café", () => {
    load.runtime.test("Order a coffee", async () => {
      for (const event of events()) {
        // eslint-disable-next-line no-await-in-loop
        await dispatcher.dispatch(event);
      }
      await wait();
    });
  });
  return { load, scenario: load.scenarios()[0] as LoadScenario };
};

const completed = (item: LoadScenario, result: IterationResult, latencyMs: number): CompletedIteration<LoadScenario, IterationResult> => ({
  item,
  vu: 2,
  dueAt: 0,
  startedAt: 0,
  endedAt: latencyMs,
  latencyMs,
  serviceMs: latencyMs,
  late: false,
  result,
});

const recorder = () => new ExemplarRecorder({ views: { root: "/cafe" }, worker: 1 });

const timing = { group: "default", intendedMs: 100, startMs: 101 };

afterEach(() => clearSecrets());

describe("the exemplar recorder", () => {
  it("holds the events of the iterations running, and none once each has ended", async () => {
    const dispatcher = EventDispatcher.create();
    const exemplars = recorder();
    const stop = exemplars.listen(dispatcher);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { load, scenario } = loadOf(dispatcher, () => eventsOf(["brewing"]), () => gate);
    const running = [1, 2, 3].map((vu) => load.iterate(scenario, { vu, timed: true }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(exemplars.buffered).toBe(3);
    release();
    for (const result of await Promise.all(running)) exemplars.record(completed(scenario, result, 10), timing);
    expect(exemplars.buffered).toBe(0);
    // Thousands of iterations on, only the candidates are held.
    for (let n = 0; n < 300; n += 1) {
      // eslint-disable-next-line no-await-in-loop
      const result = await load.iterate(scenario, { vu: 1, timed: true });
      exemplars.record(completed(scenario, result, 10), timing);
    }
    expect(exemplars.buffered).toBe(0);
    expect(exemplars.candidates().length).toBeLessThanOrEqual(8);
    stop();
  });

  it("holds nothing of an iteration that is not measured, nor of what comes after one has ended", async () => {
    const dispatcher = EventDispatcher.create();
    const exemplars = recorder();
    const stop = exemplars.listen(dispatcher);
    let late: Promise<unknown> = Promise.resolve();
    const { load, scenario } = loadOf(dispatcher, () => eventsOf([]), async () => {
      // Left running by the step: it sends its event after the iteration has been recorded.
      late = new Promise((resolve) => setTimeout(resolve, 10)).then(() => dispatcher.dispatch(eventsOf([])[0] as TestEvent));
    });
    await load.iterate(scenario, { vu: 0, timed: false });
    await late;
    expect(exemplars.buffered).toBe(0);
    const result = await load.iterate(scenario, { vu: 1, timed: true });
    exemplars.record(completed(scenario, result, 10), timing);
    await late;
    expect(exemplars.buffered).toBe(0);
    stop();
  });

  it("keeps an iteration as its facts and a scenario view, with every string masked", async () => {
    registerSecrets({ CAFE_TILL_CODE: SECRET });
    const dispatcher = EventDispatcher.create();
    const exemplars = recorder();
    const stop = exemplars.listen(dispatcher);
    const error = new Error(`till ${SECRET} refused`);
    const { load, scenario } = loadOf(dispatcher, () => eventsOf([`using ${SECRET}`], error));
    const result = await load.iterate(scenario, { vu: 2, timed: true });
    exemplars.record(completed(scenario, { ...result, error }, 42), { ...timing, errorGroup: `Error: till ${SECRET} refused` });
    stop();
    const [candidate] = exemplars.candidates();
    expect(candidate?.id).toBe("Café › Order a coffee");
    expect(candidate?.exemplar).toMatchObject({
      scenario: "Café › Order a coffee",
      errorGroup: "Error: till ‹CAFE_TILL_CODE› refused",
      group: "default",
      worker: 1,
      vu: 2,
      intendedMs: 100,
      startMs: 101,
      latencyMs: 42,
      serviceMs: 42,
      outcome: "failed",
    });
    const view = candidate?.exemplar.view;
    const item = view?.attempts[0]?.items[0];
    expect(item?.logs.map((entry) => entry.text)).toEqual(["using ‹CAFE_TILL_CODE›"]);
    expect(item?.attachments[0]?.body).toContain("‹CAFE_TILL_CODE›");
    expect(JSON.stringify(candidate?.exemplar)).not.toContain(SECRET);
  });
});

describe("what a kept view holds", () => {
  const entry = (text: string) => ({ level: "info" as const, source: "log" as const, text, at: 1 });
  const attachment = (mediaType: string, body: string) => ({ mediaType, body, bytes: body.length });

  it("is cut: long logs, long lines, long bodies, long messages and deep stacks", () => {
    const { logs, logChars, logCharsPerView, bodyChars, bodiesPerView, messageChars, frames } = EXEMPLAR_VIEW_LIMITS;
    const view = boundedView({
      version: 1,
      feature: { keyword: "Feature", name: "Café" },
      keyword: "Scenario",
      name: "Order a coffee",
      tags: [],
      attempts: [
        {
          attempt: 0,
          status: "failed",
          items: [
            {
              kind: "step",
              text: "I order a coffee",
              status: "failed",
              logs: Array.from({ length: logs + 40 }, (_, n) => entry(n === 0 ? "a".repeat(logChars + 10) : `line ${n}`)),
              attachments: [
                attachment("application/json", `"${"j".repeat(bodyChars)}"`),
                attachment("text/plain", "t".repeat(bodyChars + 5)),
                ...Array.from({ length: 6 }, () => attachment("text/plain", "u".repeat(bodyChars))),
              ],
              error: {
                name: "Error",
                message: "m".repeat(messageChars + 1),
                frames: Array.from({ length: frames + 9 }, () => ({ text: "at x", framework: false })),
              },
            },
          ],
          logs: [entry("outside")],
        },
      ],
    });
    const item = view.attempts[0]?.items[0];
    expect(item?.logs).toHaveLength(logs);
    expect(item?.logs[0]?.text).toBe(`${"a".repeat(logChars)}…`);
    expect(item?.logs.at(-1)?.text).toBe(`line ${logs - 1}`);
    expect(view.attempts[0]?.logs.map(({ text }) => text)).toEqual(["41 more log entries not kept"]);
    // A JSON body cut in two is no longer JSON: it is left out, and its size still says what it was.
    expect(item?.attachments[0]).toEqual({ mediaType: "application/json", bytes: bodyChars + 2 });
    expect(item?.attachments[1]?.body).toBe(`${"t".repeat(bodyChars)}…`);
    const kept = item?.attachments.reduce((sum, each) => sum + (each.body?.length ?? 0), 0) ?? 0;
    expect(kept).toBeLessThanOrEqual(bodiesPerView + 1);
    expect(item?.error?.message).toBe(`${"m".repeat(messageChars)}…`);
    expect(item?.error?.frames).toHaveLength(frames);

    // Long lines are cut, and only as many as fit in the view's log total are kept.
    const chatty = boundedView({
      ...view,
      attempts: [{ attempt: 0, status: "passed", items: [], logs: Array.from({ length: 50 }, () => entry("c".repeat(logChars * 2))) }],
    });
    const kept2 = chatty.attempts[0]?.logs ?? [];
    expect(kept2).toHaveLength(Math.floor(logCharsPerView / (logChars + 1)) + 1);
    expect(kept2.at(-1)?.text).toBe(`${50 - (kept2.length - 1)} more log entries not kept`);
  });

  it("names no file outside the project: a hook of Autometa's own keeps its place in the list, not its path", () => {
    const hook = (file: string) => ({
      kind: "hook" as const,
      text: "After",
      status: "passed" as const,
      location: { file, line: 3 },
      logs: [],
      attachments: [],
    });
    const view = boundedView({
      version: 1,
      feature: { keyword: "Feature", name: "Café" },
      keyword: "Scenario",
      name: "Order a coffee",
      tags: [],
      attempts: [
        {
          attempt: 0,
          status: "passed",
          logs: [],
          items: [hook("/opt/tools/runtime/standalone.ts"), hook("../elsewhere/hooks.ts"), hook("src/hooks.ts")],
        },
      ],
    });
    expect(view.attempts[0]?.items.map((item) => item.location?.file)).toEqual([undefined, undefined, "src/hooks.ts"]);
  });

  it("names no file outside the project in a step's definition, its error or its error's frames", () => {
    // The step definitions come from a shared package beside the project: their paths are this machine's own.
    const outside = "/srv/shared/steps/menu.steps.ts";
    const error = {
      name: "EnsureError",
      message: "the coffee was cold",
      location: { file: outside, line: 7 },
      frames: [
        { text: `at serve (${outside}:7:3)`, location: { file: outside, line: 7, column: 3 }, framework: false },
        { text: "at order (src/steps/order.steps.ts:4:9)", location: { file: "src/steps/order.steps.ts", line: 4, column: 9 }, framework: false },
        { text: "at new Promise (<anonymous>)", framework: true },
      ],
    };
    const view = boundedView({
      version: 1,
      feature: { keyword: "Feature", name: "Café" },
      keyword: "Scenario",
      name: "Order a coffee",
      tags: [],
      attempts: [
        {
          attempt: 0,
          status: "failed",
          logs: [],
          error,
          items: [
            {
              kind: "step" as const,
              keyword: "When ",
              text: "I order a coffee",
              status: "failed" as const,
              definition: { file: outside, line: 7 },
              error,
              logs: [],
              attachments: [],
            },
            {
              kind: "step" as const,
              keyword: "Then ",
              text: "it is hot",
              status: "skipped" as const,
              definition: { file: "src/steps/order.steps.ts", line: 12 },
              logs: [],
              attachments: [],
            },
          ],
        },
      ],
    });
    const [attempt] = view.attempts;
    expect(JSON.stringify(view)).not.toContain("/srv/shared");
    expect(attempt?.items.map((item) => item.definition?.file)).toEqual([undefined, "src/steps/order.steps.ts"]);
    for (const kept of [attempt?.items[0]?.error, attempt?.error]) {
      expect(kept?.location).toBeUndefined();
      // The project's frames and those that name no file keep their place; the one outside is left out.
      expect(kept?.frames.map((frame) => frame.text)).toEqual(["at order (src/steps/order.steps.ts:4:9)", "at new Promise (<anonymous>)"]);
    }
  });

  it("tells a file named ..something from one above the project, and knows a drive's path is outside", () => {
    const files = ["..cafe.ts", "../cafe.ts", "..", "..\\cafe.ts", "C:/x.ts", "C:\\x.ts"];
    const view = boundedView({
      version: 1,
      feature: { keyword: "Feature", name: "Café" },
      keyword: "Scenario",
      name: "Order a coffee",
      tags: [],
      attempts: [
        {
          attempt: 0,
          status: "passed",
          logs: [],
          items: files.map((file) => ({
            kind: "hook" as const,
            text: "After",
            status: "passed" as const,
            location: { file, line: 3 },
            logs: [],
            attachments: [],
          })),
        },
      ],
    });
    expect(view.attempts[0]?.items.map((item) => item.location?.file)).toEqual(["..cafe.ts", ...files.slice(1).map(() => undefined)]);
  });
});
