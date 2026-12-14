import { describe, expect, it, vi } from "vitest";

import type { ReportSink } from "./cli-runtime";
import { createCliRuntime } from "./cli-runtime";

const sinkOf = (): ReportSink & { readonly failures: string[]; readonly views: string[] } => {
  const failures: string[] = [];
  const views: string[] = [];
  return {
    failures,
    views,
    scenario: (view) => views.push(view.name),
    failure: (name) => failures.push(name),
    end: () => undefined,
  };
};

/** Two features and a load failure, each registered the way the standalone plan does, with a mark after each. */
const register = () => {
  const created = createCliRuntime({ write: () => undefined });
  const { runtime, checkpoint } = created;
  const marks: ReturnType<typeof checkpoint>[] = [checkpoint()];
  const order: string[] = [];
  runtime.suite("First", () => {
    runtime.test("a1", () => void order.push("a1"));
    runtime.test("a2", () => void order.push("a2"));
  });
  marks.push(checkpoint());
  runtime.suite("Second", () => {
    runtime.beforeAll(() => void order.push("second:before"));
    runtime.test("b1", () => void order.push("b1"));
    runtime.afterAll(() => void order.push("second:after"));
  });
  marks.push(checkpoint());
  runtime.loadFailure?.("features/broken.feature", new Error("could not be placed"));
  marks.push(checkpoint());
  runtime.afterAll(() => void order.push("process:end"));
  return { ...created, marks, order, range: (index: number) => ({ from: marks[index] as never, to: marks[index + 1] as never }) };
};

describe("a runtime session", () => {
  it("runs only the files of a range, reporting each scenario to its sink, and never twice", async () => {
    const { openSession, order, range } = register();
    const sink = sinkOf();
    const session = openSession({ sink });

    await session.runFiles(range(1));
    expect(order).toEqual(["second:before", "b1", "second:after"]);
    await session.runFiles(range(0));
    expect(order.slice(3)).toEqual(["a1", "a2"]);

    const summary = session.finish();
    expect(summary.scenarios.map((scenario) => scenario.name)).toEqual(["b1", "a1", "a2"]);
    expect(summary).toMatchObject({ total: 3, passed: 3, success: true });
  });

  it("reports a feature that failed to load through the sink, not the terminal", async () => {
    const { openSession, range } = register();
    const sink = sinkOf();
    const session = openSession({ sink });
    await session.runFiles(range(2));
    const summary = session.finish();
    expect(sink.failures).toEqual(["features/broken.feature"]);
    expect(summary).toMatchObject({ failed: 1, success: false });
  });

  it("runs the root-level hooks at the end of the process, once, when something ran", async () => {
    const { openSession, order, range } = register();
    const session = openSession({ sink: sinkOf() });
    await session.runFiles(range(0));
    expect(order).not.toContain("process:end");
    await session.runProcessEnd();
    expect(order.at(-1)).toBe("process:end");
    session.finish();
  });

  it("takes the focus from the caller: a focus in another file skips every scenario that is not focused", async () => {
    const { openSession, order, range } = register();
    const session = openSession({ sink: sinkOf(), focused: true });
    await session.runFiles(range(0));
    expect(order).toEqual([]);
    expect(session.finish()).toMatchObject({ skipped: 2, total: 2 });
  });

  it("reports the focus of its own registrations", () => {
    const { runtime, focused } = createCliRuntime({ write: () => undefined });
    expect(focused()).toBe(false);
    runtime.suite("only", () => runtime.test.only("focused", () => undefined));
    expect(focused()).toBe(true);
  });

  it("lists the scenarios of a range in the order they run, with the headings they sit under", () => {
    const { openSession, range } = register();
    const session = openSession({ sink: sinkOf() });
    expect(session.scenarios(range(0)).map((scenario) => [scenario.fullName, scenario.suites.map((suite) => suite.title)])).toEqual([
      ["First › a1", ["First"]],
      ["First › a2", ["First"]],
    ]);
    session.finish();
  });

  it("tells the caller when a scenario starts and when its report is recorded", async () => {
    const { openSession, range } = register();
    const events: string[] = [];
    const session = openSession({
      sink: sinkOf(),
      onScenarioStart: (scenario) => events.push(`start ${scenario.fullName}`),
      onReport: (report) => events.push(`report ${report.fullName} ${report.status}`),
    });
    await session.runFiles(range(0));
    expect(events).toEqual(["start First › a1", "report First › a1 passed", "start First › a2", "report First › a2 passed"]);
    session.finish();
  });

  it("stops after the current scenario when aborted, and still runs the teardown of what began", async () => {
    const { runtime, openSession, checkpoint } = createCliRuntime({ write: () => undefined });
    const order: string[] = [];
    const from = checkpoint();
    const session = openSession({ sink: sinkOf() });
    runtime.suite("Feature", () => {
      runtime.beforeAll(() => void order.push("before"));
      runtime.test("one", () => {
        order.push("one");
        session.abort();
      });
      runtime.test("two", () => void order.push("two"));
      runtime.afterAll(() => void order.push("after"));
    });
    runtime.suite("Next", () => {
      runtime.beforeAll(() => void order.push("next:before"));
      runtime.test("three", () => void order.push("three"));
    });
    await session.runFiles({ from, to: checkpoint() });
    expect(order).toEqual(["before", "one", "after"]);
    expect(session.finish().scenarios.map((scenario) => scenario.name)).toEqual(["one"]);
  });

  it("is what execute is: one session over everything, with the report written to the terminal", async () => {
    const lines: string[] = [];
    const handler = vi.fn();
    const { runtime, execute } = createCliRuntime({ write: (line) => lines.push(line) });
    runtime.suite("Feature", () => runtime.test("runs", handler));
    const summary = await execute();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(summary.passed).toBe(1);
    expect(lines.join("\n")).toContain("runs");
  });
});
