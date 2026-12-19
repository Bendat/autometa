import { IdGenerator, type Envelope } from "@cucumber/messages";
import { getEventDispatcher, resetEventBus } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  MemorySink,
  MessagesMapper,
  startMessagesFormatter,
  startWorkerMessages,
  type DefinitionCatalogue,
  type MessagesFormatter,
} from "../index.js";
import { META, expectGolden, kindsOf } from "./fixtures.js";
import { Clock, Script, failure, picklesOf } from "./script.js";
import { casesOf, kindCounts, problemsIn } from "./stream-checks.js";

/**
 * The Messages stream written by several processes (D-149). The main process writes the head of the stream and the end
 * of it; each worker maps its own scenarios and sends each one as a batch; the main process appends the batches as they
 * arrive. These specs stand in for the workers with mappers of their own, fed the events a worker's executor would emit.
 */

const ORDERS = `Feature: Orders
  Scenario: A flat white is ordered
    Given the café is open
    When I order a flat white

  Scenario: An order needs a drink
    Given the café is open
    When I order nothing
`;
const BILLS = `Feature: Bills
  Scenario: A bill adds up its orders
    Given the café is open
    Then the bill is correct
`;
const TABS = `Feature: Tabs
  Scenario: A tab is closed
    Given the café is open
    Then the bill is correct
`;
const SOURCES: Readonly<Record<string, string>> = {
  "features/orders.feature": ORDERS,
  "features/bills.feature": BILLS,
  "features/tabs.feature": TABS,
};

const REFUNDS = `Feature: Refunds
  Scenario: A refund is recorded
    Given the café is open
    Then the bill is correct

  Scenario: A refund over the limit is refused
    Given the café is open
    Then the bill is correct

  Scenario: A refund is listed
    Given the café is open
    Then the bill is correct
`;
/** Every feature a spec may use; the stream's head holds only the ones it is started with. */
const ALL_SOURCES: Readonly<Record<string, string>> = { ...SOURCES, "features/refunds.feature": REFUNDS };

const CATALOGUE: DefinitionCatalogue = {
  steps: [
    { id: "def-open", expression: "the café is open", uri: "src/steps.ts", line: 3 },
    { id: "def-order", expression: "I order a flat white", uri: "src/steps.ts", line: 4 },
    { id: "def-bill", expression: "the bill is correct", uri: "src/steps.ts", line: 5 },
  ],
  hooks: [{ id: "hook-seed", kind: "beforeScenario", name: "seed the till", uri: "src/hooks.ts", line: 3 }],
};

/** A worker's ids: unlike the main process's, they would collide with it if the stream did not keep them apart. */
const idsOf = (prefix: string): IdGenerator.NewId => {
  let next = 0;
  return () => `${prefix}-${(next += 1)}`;
};

interface Rig {
  readonly sink: MemorySink;
  readonly formatter: MessagesFormatter;
}

function startMain(options: { readonly features?: readonly string[]; readonly catalogue?: DefinitionCatalogue } = {}): Rig {
  const sink = new MemorySink();
  const formatter = startMessagesFormatter({
    sink,
    meta: META,
    readSource: (uri) => ALL_SOURCES[uri],
    newId: IdGenerator.incrementing(),
    features: options.features ?? Object.keys(SOURCES),
    catalogue: options.catalogue ?? CATALOGUE,
    now: () => 1_700_000_000_000,
  });
  return { sink, formatter };
}

/** What a worker process does with its mapper, by hand: it is given the run's context and each file's envelopes. */
class StandInWorker {
  readonly mapper: MessagesMapper;

  constructor(
    readonly workerId: string,
    private readonly main: Rig
  ) {
    this.mapper = new MessagesMapper({
      workerId,
      newId: idsOf(`w${workerId}`),
      // A worker is handed what the main process wrote: it never reads a feature file of its own.
      readSource: () => undefined,
      onWarning: () => undefined,
    });
    this.mapper.startWorker(main.formatter.workerContext());
  }

  /** Takes the file as the main process wrote it, then runs the scripts and sends what each one made as a batch. */
  run(uri: string, ...scripts: Script[]): Envelope[][] {
    this.mapper.adoptFeature(uri, this.main.formatter.featureEnvelopes(uri));
    const batches: Envelope[][] = [];
    for (const script of scripts) {
      for (const event of script.events) {
        const out = this.mapper.handle(event);
        if (out.length > 0) {
          batches.push(out);
        }
      }
    }
    return batches;
  }

  end(timestamp: number): Envelope[] {
    return this.mapper.finishWorker({ timestamp });
  }
}

const scenario = (
  uri: string,
  index: number,
  clock: Clock,
  steps: readonly { definitionId: string; status?: "passed" | "failed"; error?: unknown }[],
  retry: { readonly attempt: number; readonly willBeRetried: boolean } = { attempt: 0, willBeRetried: false }
): Script => {
  const pickle = picklesOf(uri, ALL_SOURCES[uri] as string)[index] as NonNullable<ReturnType<typeof picklesOf>[number]>;
  const script = new Script(pickle, clock).featureStarted().scenarioStarted();
  steps.forEach((step, at) => script.step(at, { durationMs: 2, ...step }));
  const failed = steps.some((step) => step.status === "failed");
  return script
    .scenarioCompleted({ status: failed ? "failed" : "passed", durationMs: 10, ...(retry.willBeRetried ? { attempt: retry.attempt, willBeRetried: true } : {}) })
    .featureCompleted();
};

const OPEN = { definitionId: "def-open" } as const;

describe("the mapper in worker mode", () => {
  it("writes a scenario against the pickles the main process wrote, as one batch, with its worker's id", () => {
    const main = startMain();
    const head = main.sink.envelopes.slice();
    const worker = new StandInWorker("2", main);

    const batches = worker.run("features/bills.feature", scenario("features/bills.feature", 0, new Clock(), [OPEN, { definitionId: "def-bill" }]));

    expect(batches).toHaveLength(1);
    const batch = batches[0] as Envelope[];
    // Nothing of the head is written again: the source, the document and the pickles are the main process's.
    expect(kindsOf(batch)).not.toContain("source");
    expect(kindsOf(batch)).not.toContain("gherkinDocument");
    expect(kindsOf(batch)).not.toContain("pickle");
    expect(kindsOf(batch)).not.toContain("stepDefinition");
    const pickle = head.find((envelope) => envelope.pickle?.name === "A bill adds up its orders")?.pickle;
    const testCase = batch.find((envelope) => envelope.testCase)?.testCase;
    expect(testCase?.pickleId).toBe(pickle?.id);
    expect(testCase?.testRunStartedId).toBe(head.find((envelope) => envelope.testRunStarted)?.testRunStarted?.id);
    // The definitions are the catalogue's: the test steps point at the ids the main process listed.
    expect(testCase?.testSteps.flatMap((step) => step.stepDefinitionIds ?? [])).toEqual(["def-open", "def-bill"]);
    expect(batch.find((envelope) => envelope.testCaseStarted)?.testCaseStarted?.workerId).toBe("2");
  });

  it("matches outline rows and repeated names within the file it was given", () => {
    const outline = `Feature: Outline
  Scenario Outline: A drink
    Given the café is open
    When I order a flat white

    Examples:
      | drink |
      | one   |
      | two   |
`;
    const sink = new MemorySink();
    const sources: Record<string, string> = { "features/outline.feature": outline };
    const formatter = startMessagesFormatter({
      sink,
      meta: META,
      readSource: (uri) => sources[uri],
      newId: IdGenerator.incrementing(),
      features: ["features/outline.feature"],
      catalogue: CATALOGUE,
    });
    const mapper = new MessagesMapper({ workerId: "1", newId: idsOf("w1"), readSource: () => undefined, onWarning: () => undefined });
    mapper.startWorker(formatter.workerContext());
    mapper.adoptFeature("features/outline.feature", formatter.featureEnvelopes("features/outline.feature"));

    const clock = new Clock();
    const batches = picklesOf("features/outline.feature", outline).map((pickle) => {
      const script = new Script(pickle, clock).featureStarted().scenarioStarted();
      script.step(0, { definitionId: "def-open" }).step(1, { definitionId: "def-order" });
      script.scenarioCompleted({ status: "passed" }).featureCompleted();
      return script.events.flatMap((event) => mapper.handle(event));
    });
    const pickleIds = batches.map((batch) => batch.find((envelope) => envelope.testCase)?.testCase?.pickleId);
    const written = formatter.featureEnvelopes("features/outline.feature").flatMap((envelope) => (envelope.pickle ? [envelope.pickle.id] : []));
    // Two rows with the same text are two pickles, each claimed once.
    expect(pickleIds).toEqual(written);
    expect(new Set(pickleIds).size).toBe(2);
  });

  it("writes no testRunFinished when its worker ends, and closes the run hooks it left open", () => {
    const main = startMain();
    const worker = new StandInWorker("1", main);
    const script = new Script(picklesOf("features/bills.feature", BILLS)[0] as never, new Clock()).featureStarted();
    script.featureHook("beforeFeature", { hookId: "hook-open-shop", name: "open the shop" });
    const batches = worker.run("features/bills.feature", script);
    expect(kindsOf(batches.flat())).toEqual(["hook", "testRunHookStarted", "testRunHookFinished"]);
    expect(batches.flat().find((envelope) => envelope.testRunHookStarted)?.testRunHookStarted?.workerId).toBe("1");

    expect(worker.end(1_700_000_001_000)).toEqual([]);
  });

  it("gives the context as plain data, so it can cross a channel", () => {
    const main = startMain();
    const context = main.formatter.workerContext();
    expect(JSON.parse(JSON.stringify(context))).toEqual(context);
    expect(context.stepDefinitionIds).toEqual(["def-open", "def-order", "def-bill"]);
    expect(context.hooks).toEqual([{ id: "hook-seed", role: "before-case" }]);
  });
});

describe("a stream written by the main process and two workers", () => {
  const twoWorkers = (): { readonly envelopes: Envelope[]; readonly rig: Rig } => {
    const rig = startMain();
    const clock = new Clock(1_700_000_000_100);
    const one = new StandInWorker("1", rig);
    const two = new StandInWorker("2", rig);
    // The files are handed out in file order; worker 2's file ends before worker 1's: batches arrive interleaved.
    const ordersOne = one.run(
      "features/orders.feature",
      scenario("features/orders.feature", 0, clock, [OPEN, { definitionId: "def-order" }]),
      scenario("features/orders.feature", 1, clock, [OPEN, { definitionId: "def-order", status: "failed", error: failure("no drink") }])
    );
    const bills = two.run("features/bills.feature", scenario("features/bills.feature", 0, clock, [OPEN, { definitionId: "def-bill" }]));
    const tabs = two.run("features/tabs.feature", scenario("features/tabs.feature", 0, clock, [OPEN, { definitionId: "def-bill" }]));
    const arrival = [bills[0], ordersOne[0], tabs[0], ordersOne[1]] as Envelope[][];
    for (const batch of arrival) {
      rig.formatter.append(batch);
    }
    rig.formatter.append(one.end(1_700_000_002_000));
    rig.formatter.append(two.end(1_700_000_002_000));
    rig.formatter.finish({ success: false });
    return { envelopes: rig.sink.envelopes, rig };
  };

  it("is well formed whatever order the batches arrived in", () => {
    expect(problemsIn(twoWorkers().envelopes)).toEqual([]);
  });

  it("writes the head once, the batches whole in arrival order, and testRunFinished last", async () => {
    const { envelopes } = twoWorkers();
    const kinds = kindsOf(envelopes);
    expect(kinds.slice(0, 1)).toEqual(["meta"]);
    expect(kinds.at(-1)).toBe("testRunFinished");
    expect(kinds.filter((kind) => kind === "testRunStarted")).toHaveLength(1);
    expect(kinds.filter((kind) => kind === "testRunFinished")).toHaveLength(1);
    // A batch is never broken by another: each testCase is followed by its own testCaseStarted.
    const started = envelopes.flatMap((envelope, at) => (envelope.testCase ? [at] : []));
    for (const at of started) {
      expect(envelopes[at + 1]?.testCaseStarted?.testCaseId).toBe(envelopes[at]?.testCase?.id);
    }
    await expectGolden("two-workers", envelopes);
  });

  it("says which worker ran each test case", () => {
    const { envelopes } = twoWorkers();
    const workers = casesOf(envelopes).map((entry) => `${entry.name}=${entry.workerId}`);
    expect(workers).toEqual([
      "A bill adds up its orders=2",
      "A flat white is ordered=1",
      "An order needs a drink=1",
      "A tab is closed=2",
    ]);
  });

  it("is the serial stream but for ids, worker ids and order", () => {
    const workers = twoWorkers().envelopes;

    // The same scenarios, run in one process.
    const clock = new Clock(1_700_000_000_100);
    const single = new MessagesMapper({ newId: IdGenerator.incrementing(), readSource: (uri) => SOURCES[uri], onWarning: () => undefined });
    const out: Envelope[] = single.start({ timestamp: 1_700_000_000_000, meta: META, features: Object.keys(SOURCES), catalogue: CATALOGUE });
    const scripts = [
      scenario("features/orders.feature", 0, clock, [OPEN, { definitionId: "def-order" }]),
      scenario("features/orders.feature", 1, clock, [OPEN, { definitionId: "def-order", status: "failed", error: failure("no drink") }]),
      scenario("features/bills.feature", 0, clock, [OPEN, { definitionId: "def-bill" }]),
      scenario("features/tabs.feature", 0, clock, [OPEN, { definitionId: "def-bill" }]),
    ];
    for (const script of scripts) {
      for (const event of script.events) {
        out.push(...single.handle(event));
      }
    }
    out.push(...single.finish({ timestamp: 1_700_000_002_000, success: false }));

    expect(problemsIn(out)).toEqual([]);
    expect(kindCounts(workers)).toEqual(kindCounts(out));
    expect(casesOf(workers).map(({ workerId: _worker, ...rest }) => rest)).toEqual(
      casesOf(out).map(({ workerId: _worker, ...rest }) => rest)
    );
    expect(casesOf(out).every((entry) => entry.workerId === undefined)).toBe(true);
  });

  it("writes a definition that two workers each found once", () => {
    const rig = startMain();
    const clock = new Clock();
    const one = new StandInWorker("1", rig);
    const two = new StandInWorker("2", rig);
    // The hook is not in the catalogue, so each worker writes it when its first run hook starts.
    const hookRun = (uri: string): Script => {
      const script = new Script(picklesOf(uri, SOURCES[uri] as string)[0] as never, clock).featureStarted();
      script.featureHook("beforeFeature", { hookId: "hook-open-shop", name: "open the shop" });
      return script;
    };
    rig.formatter.append(one.run("features/bills.feature", hookRun("features/bills.feature")).flat());
    rig.formatter.append(two.run("features/tabs.feature", hookRun("features/tabs.feature")).flat());
    rig.formatter.finish({ success: true });

    const hooks = rig.sink.envelopes.flatMap((envelope) => (envelope.hook ? [envelope.hook.id] : []));
    expect(hooks.filter((id) => id === "hook-open-shop")).toHaveLength(1);
    expect(problemsIn(rig.sink.envelopes)).toEqual([]);
    const started = rig.sink.envelopes.flatMap((envelope) => (envelope.testRunHookStarted ? [envelope.testRunHookStarted.workerId] : []));
    expect(started).toEqual(["1", "2"]);
  });

  it("shares the hook behind a failure that belongs to no step", () => {
    const rig = startMain();
    const clock = new Clock();
    const one = new StandInWorker("1", rig);
    const two = new StandInWorker("2", rig);
    const broken = (uri: string): Script => {
      const script = new Script(picklesOf(uri, SOURCES[uri] as string)[0] as never, clock).featureStarted().scenarioStarted();
      script.step(0, { definitionId: "def-open" }).step(1, { definitionId: "def-bill" });
      return script.scenarioCompleted({ status: "failed", error: failure("the world would not dispose") });
    };
    rig.formatter.append(one.run("features/bills.feature", broken("features/bills.feature")).flat());
    rig.formatter.append(two.run("features/tabs.feature", broken("features/tabs.feature")).flat());
    rig.formatter.finish({ success: false });

    const lifecycle = rig.sink.envelopes.filter((envelope) => envelope.hook?.name === "scenario lifecycle");
    expect(lifecycle).toHaveLength(1);
    const steps = rig.sink.envelopes.flatMap((envelope) => envelope.testCase?.testSteps ?? []);
    expect(new Set(steps.filter((step) => step.hookId === lifecycle[0]?.hook?.id).map((step) => step.hookId)).size).toBe(1);
    expect(steps.filter((step) => step.hookId === lifecycle[0]?.hook?.id)).toHaveLength(2);
    expect(problemsIn(rig.sink.envelopes)).toEqual([]);
  });
});

describe("a worker that ended while it had a feature file", () => {
  const REFUNDS_URI = "features/refunds.feature";
  const lost = failure("AM3501: Worker 1 ended while this scenario was running (signal SIGKILL).", "DiagnosticError");

  /** Worker 1 finished the first refund scenario and a run hook was open when it died, in the middle of the second. */
  const died = (): { readonly envelopes: Envelope[]; readonly rig: Rig } => {
    const rig = startMain({ features: [REFUNDS_URI, "features/bills.feature"] });
    const clock = new Clock(1_700_000_000_100);
    const worker = new StandInWorker("1", rig);
    const other = new StandInWorker("2", rig);
    const done = scenario(REFUNDS_URI, 0, clock, [OPEN, { definitionId: "def-bill" }]);
    const hook = new Script(picklesOf(REFUNDS_URI, REFUNDS)[1] as never, clock);
    // The hook's end is never sent: the worker died with it open.
    hook.featureHook("beforeFeature", { hookId: "hook-open-shop", name: "open the shop" });
    const sent = worker.run(REFUNDS_URI, done);
    const open = worker.mapper.handle(hook.events.at(-2) as never).concat(worker.mapper.handle(hook.events.at(-1) as never));
    rig.formatter.append(sent.flat());
    // Only the start of the hook reached the main process.
    rig.formatter.append(open.filter((envelope) => !envelope.testRunHookFinished));
    rig.formatter.append(other.run("features/bills.feature", scenario("features/bills.feature", 0, clock, [OPEN, { definitionId: "def-bill" }])).flat());
    rig.formatter.workerEnded({
      workerId: "1",
      uri: REFUNDS_URI,
      inFlight: "A refund over the limit is refused",
      unstarted: ["A refund is listed"],
      error: lost,
    });
    rig.formatter.finish({ success: false });
    return { envelopes: rig.sink.envelopes, rig };
  };

  it("writes the scenario that was running as failed and the rest of the file as skipped", () => {
    const { envelopes } = died();
    expect(problemsIn(envelopes)).toEqual([]);
    const cases = casesOf(envelopes).filter((entry) => entry.uri === REFUNDS_URI);
    expect(cases.map((entry) => [entry.name, entry.workerId])).toEqual([
      ["A refund is listed", "1"],
      ["A refund is recorded", "1"],
      ["A refund over the limit is refused", "1"],
    ]);
    const byName = Object.fromEntries(cases.map((entry) => [entry.name, entry.steps]));
    expect(byName["A refund is recorded"]).toEqual(["step the café is open: PASSED", "step the bill is correct: PASSED"]);
    // A reader takes the most severe step result: the failed one is the scenario's.
    expect(byName["A refund over the limit is refused"]).toEqual([
      "step the café is open: SKIPPED",
      "step the bill is correct: SKIPPED",
      "hook scenario lifecycle: FAILED",
    ]);
    expect(byName["A refund is listed"]).toEqual(["step the café is open: SKIPPED", "step the bill is correct: SKIPPED"]);
  });

  it("carries the worker's failure as the failed scenario's exception, and says why the others were skipped", () => {
    const { envelopes } = died();
    const failed = envelopes.flatMap((envelope) => (envelope.testStepFinished?.testStepResult.status === "FAILED" ? [envelope.testStepFinished.testStepResult] : []));
    expect(failed).toHaveLength(1);
    expect(failed[0]?.exception?.message).toContain("AM3501: Worker 1 ended while this scenario was running (signal SIGKILL).");
    const outcomes = envelopes.flatMap((envelope) =>
      envelope.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" ? [JSON.parse(envelope.attachment.body) as { status: string; reason?: string }] : []
    );
    expect(outcomes).toEqual([{ version: 1, status: "skipped", reason: "worker-ended" }]);
    // Each lost scenario is a test case started once, under the worker whose file it was.
    const started = envelopes.flatMap((envelope) => (envelope.testCaseStarted ? [envelope.testCaseStarted.workerId] : []));
    expect(started.filter((worker) => worker === "1")).toHaveLength(3);
  });

  it("ends the run hook the worker left open, as failed, and leaves other workers' hooks alone", () => {
    const { envelopes } = died();
    const started = envelopes.flatMap((envelope) => (envelope.testRunHookStarted ? [envelope.testRunHookStarted] : []));
    const finished = envelopes.flatMap((envelope) => (envelope.testRunHookFinished ? [envelope.testRunHookFinished] : []));
    expect(started).toHaveLength(1);
    expect(finished.map((entry) => [entry.testRunHookStartedId, entry.result.status])).toEqual([[started[0]?.id, "FAILED"]]);
  });

  it("matches the lost scenarios to the pickles that no scenario has used, in file order, whatever their names", () => {
    const rig = startMain({ features: [REFUNDS_URI] });
    const worker = new StandInWorker("1", rig);
    rig.formatter.append(worker.run(REFUNDS_URI, scenario(REFUNDS_URI, 0, new Clock(), [OPEN, { definitionId: "def-bill" }])).flat());
    // An outline row's name is not its pickle's name: the order of the file decides.
    rig.formatter.workerEnded({ workerId: "1", uri: REFUNDS_URI, inFlight: "A refund over the limit is refused (row 1)", unstarted: ["Another row"], error: lost });
    rig.formatter.finish({ success: false });
    expect(problemsIn(rig.sink.envelopes)).toEqual([]);
    const pickles = rig.sink.envelopes.flatMap((envelope) => (envelope.pickle ? [envelope.pickle.id] : []));
    const used = rig.sink.envelopes.flatMap((envelope) => (envelope.testCase ? [envelope.testCase.pickleId] : []));
    expect(used).toEqual(pickles);
  });

  describe("while a retry was running", () => {
    const pickleIdOf = (envelopes: readonly Envelope[], name: string): string | undefined => envelopes.find((envelope) => envelope.pickle?.name === name)?.pickle?.id;

    const retried = (second: "retried" | "passed" = "retried"): { readonly envelopes: Envelope[]; readonly rig: Rig } => {
      const rig = startMain({ features: [REFUNDS_URI] });
      const clock = new Clock(1_700_000_000_100);
      const worker = new StandInWorker("1", rig);
      const first = scenario(REFUNDS_URI, 0, clock, [OPEN, { definitionId: "def-bill" }]);
      // The second scenario failed its first attempt, which will be retried; the worker died during the retry. Both attempts are
      // the same scenario, so they share its pickle.
      const pickle = picklesOf(REFUNDS_URI, REFUNDS)[1] as NonNullable<ReturnType<typeof picklesOf>[number]>;
      const attempt = (script: Script, steps: readonly { definitionId: string; status?: "failed"; error?: unknown }[], metadata: { status: "passed" | "failed"; attempt?: number; willBeRetried?: boolean }): Script => {
        script.scenarioStarted();
        steps.forEach((step, at) => script.step(at, { durationMs: 2, ...step }));
        return script.scenarioCompleted({ durationMs: 10, ...metadata });
      };
      const failing = attempt(new Script(pickle, clock), [OPEN, { definitionId: "def-bill", status: "failed", error: failure("the till did not answer") }], { status: "failed", attempt: 0, willBeRetried: true });
      rig.formatter.append(worker.run(REFUNDS_URI, first, failing).flat());
      if (second === "passed") {
        rig.formatter.append(worker.run(REFUNDS_URI, attempt(new Script(pickle, clock), [OPEN, { definitionId: "def-bill" }], { status: "passed", attempt: 1 }).featureCompleted()).flat());
      }
      rig.formatter.workerEnded({
        workerId: "1",
        uri: REFUNDS_URI,
        ...(second === "retried" ? { inFlight: "A refund over the limit is refused" } : {}),
        unstarted: ["A refund is listed"],
        error: lost,
      });
      rig.formatter.finish({ success: false });
      return { envelopes: rig.sink.envelopes, rig };
    };

    it("finishes the scenario that was being retried as its next attempt, not as another scenario", () => {
      const { envelopes } = retried();
      expect(problemsIn(envelopes)).toEqual([]);
      const cases = casesOf(envelopes);
      // By name, then attempt.
      expect(cases.map((entry) => [entry.name, entry.attempt, entry.willBeRetried, entry.workerId])).toEqual([
        ["A refund is listed", 0, false, "1"],
        ["A refund is recorded", 0, false, "1"],
        ["A refund over the limit is refused", 0, true, "1"],
        ["A refund over the limit is refused", 1, false, "1"],
      ]);
      const [listed, , firstAttempt, retry] = cases;
      expect(firstAttempt?.steps).toEqual(["step the café is open: PASSED", "step the bill is correct: FAILED"]);
      expect(retry?.steps).toEqual(["step the café is open: SKIPPED", "step the bill is correct: SKIPPED", "hook scenario lifecycle: FAILED"]);
      expect(listed?.steps).toEqual(["step the café is open: SKIPPED", "step the bill is correct: SKIPPED"]);
    });

    it("writes the retry for the same pickle, as a later attempt that ran a hook would be, with the failure that ended the worker", () => {
      const { envelopes } = retried();
      const pickleId = pickleIdOf(envelopes, "A refund over the limit is refused");
      // The first attempt's test case has no step for a failure that belongs to no step, so the retry is written against a revised
      // test case of the same pickle: the first attempt's steps, and the failure's.
      const testCases = envelopes.flatMap((envelope) => (envelope.testCase ? [envelope.testCase] : [])).filter((testCase) => testCase.pickleId === pickleId);
      expect(testCases).toHaveLength(2);
      expect(testCases[1]?.testSteps).toHaveLength((testCases[0]?.testSteps.length ?? 0) + 1);
      const started = envelopes.flatMap((envelope) => (envelope.testCaseStarted ? [envelope.testCaseStarted] : [])).filter((entry) => testCases.some((testCase) => testCase.id === entry.testCaseId));
      expect(started.map((entry) => entry.attempt)).toEqual([0, 1]);
      const failed = envelopes.flatMap((envelope) => (envelope.testStepFinished?.testStepResult.exception?.message?.includes("AM3501") ? [envelope.testStepFinished] : []));
      expect(failed).toHaveLength(1);
      expect(failed[0]?.testCaseStartedId).toBe(started[1]?.id);
      // The scenario that was not started takes the pickle after it, whatever the names say: every pickle is used once.
      const pickles = envelopes.flatMap((envelope) => (envelope.pickle ? [envelope.pickle.id] : []));
      const used = new Set(envelopes.flatMap((envelope) => (envelope.testCase ? [envelope.testCase.pickleId] : [])));
      expect(used).toEqual(new Set(pickles));
    });

    it("reuses the test case when the first attempt already had a step for the failure", () => {
      const rig = startMain({ features: [REFUNDS_URI] });
      const clock = new Clock(1_700_000_000_100);
      const worker = new StandInWorker("1", rig);
      const pickle = picklesOf(REFUNDS_URI, REFUNDS)[0] as NonNullable<ReturnType<typeof picklesOf>[number]>;
      // A first attempt that failed outside every step: the scenario's test case has the lifecycle step.
      const script = new Script(pickle, clock).featureStarted().scenarioStarted();
      script.step(0, { durationMs: 2, definitionId: "def-open" }).step(1, { durationMs: 2, definitionId: "def-bill" });
      script.scenarioCompleted({ status: "failed", durationMs: 10, attempt: 0, willBeRetried: true, error: failure("the world would not build") });
      rig.formatter.append(worker.run(REFUNDS_URI, script).flat());
      rig.formatter.workerEnded({ workerId: "1", uri: REFUNDS_URI, inFlight: "A refund is recorded", unstarted: [], error: lost });
      rig.formatter.finish({ success: false });
      expect(problemsIn(rig.sink.envelopes)).toEqual([]);
      expect(rig.sink.envelopes.filter((envelope) => envelope.testCase)).toHaveLength(1);
      expect(casesOf(rig.sink.envelopes).map((entry) => [entry.attempt, entry.willBeRetried])).toEqual([
        [0, true],
        [1, false],
      ]);
    });

    it("writes nothing for a retry that the worker finished before it died", () => {
      const { envelopes } = retried("passed");
      expect(problemsIn(envelopes)).toEqual([]);
      expect(casesOf(envelopes).map((entry) => [entry.name, entry.attempt, entry.willBeRetried])).toEqual([
        ["A refund is listed", 0, false],
        ["A refund is recorded", 0, false],
        ["A refund over the limit is refused", 0, true],
        ["A refund over the limit is refused", 1, false],
      ]);
    });
  });

  describe("while a repetition was running", () => {
    /** The second scenario is repeated twice; the worker finished the first repetition and died during the second. */
    const repeated = (): { readonly envelopes: Envelope[] } => {
      const rig = startMain({ features: [REFUNDS_URI] });
      const clock = new Clock(1_700_000_000_100);
      const worker = new StandInWorker("1", rig);
      const first = scenario(REFUNDS_URI, 0, clock, [OPEN, { definitionId: "def-bill" }]);
      const pickle = picklesOf(REFUNDS_URI, REFUNDS)[1] as NonNullable<ReturnType<typeof picklesOf>[number]>;
      const script = new Script(pickle, clock).scenarioStarted();
      script.step(0, { durationMs: 2, definitionId: "def-open" }).step(1, { durationMs: 2, definitionId: "def-bill" });
      script.scenarioCompleted({ status: "passed", durationMs: 10, repeat: { index: 0, of: 2 } });
      rig.formatter.append(worker.run(REFUNDS_URI, first, script).flat());
      rig.formatter.workerEnded({
        workerId: "1",
        uri: REFUNDS_URI,
        inFlight: "A refund over the limit is refused",
        unstarted: ["A refund is listed"],
        error: lost,
      });
      rig.formatter.finish({ success: false });
      return { envelopes: rig.sink.envelopes };
    };

    it("writes the lost repetition for the pickle it repeats, not for the next scenario's", () => {
      const { envelopes } = repeated();
      expect(problemsIn(envelopes)).toEqual([]);
      const pickleOf = (name: string): string | undefined => envelopes.find((envelope) => envelope.pickle?.name === name)?.pickle?.id;
      const testCasesOf = (name: string) => envelopes.flatMap((envelope) => (envelope.testCase?.pickleId === pickleOf(name) ? [envelope.testCase] : []));
      expect(testCasesOf("A refund over the limit is refused")).toHaveLength(2);
      expect(testCasesOf("A refund is listed")).toHaveLength(1);
      expect(envelopes.filter((envelope) => envelope.pickle)).toHaveLength(3);
      const cases = casesOf(envelopes);
      expect(cases.map((entry) => [entry.name, entry.attempt, entry.steps.at(-1)])).toEqual([
        ["A refund is listed", 0, "step the bill is correct: SKIPPED"],
        ["A refund is recorded", 0, "step the bill is correct: PASSED"],
        ["A refund over the limit is refused", 0, "step the bill is correct: PASSED"],
        ["A refund over the limit is refused", 0, "hook scenario lifecycle: FAILED"],
      ]);
    });

    it.each(["pending", "skipped"] as const)(
      "does not write the next repetition of a scenario whose repetition ended %s: the lost scenario is the one the worker died in",
      (status) => {
        const rig = startMain({ features: [REFUNDS_URI] });
        const clock = new Clock(1_700_000_000_100);
        const worker = new StandInWorker("1", rig);
        const pickle = picklesOf(REFUNDS_URI, REFUNDS)[1] as NonNullable<ReturnType<typeof picklesOf>[number]>;
        // The first of two repetitions ends `status`, which ends the repetition: the worker goes on to another scenario.
        const script = new Script(pickle, clock).scenarioStarted();
        script.step(0, { durationMs: 2, definitionId: "def-open" }).step(1, { durationMs: 2, definitionId: "def-bill" });
        script.scenarioCompleted({ status, durationMs: 10, repeat: { index: 0, of: 2 } });
        rig.formatter.append(worker.run(REFUNDS_URI, script).flat());
        rig.formatter.workerEnded({ workerId: "1", uri: REFUNDS_URI, inFlight: "A refund is listed", unstarted: [], error: lost });
        rig.formatter.finish({ success: false });
        const stream = rig.sink.envelopes;
        expect(problemsIn(stream)).toEqual([]);
        const pickleOf = (name: string): string | undefined => stream.find((envelope) => envelope.pickle?.name === name)?.pickle?.id;
        const testCasesOf = (name: string) => stream.flatMap((envelope) => (envelope.testCase?.pickleId === pickleOf(name) ? [envelope.testCase] : []));
        // The scenario that ended is one test case, and the one the worker died in is another, on its own pickle.
        expect(testCasesOf("A refund over the limit is refused")).toHaveLength(1);
        expect(testCasesOf("A refund is listed")).toHaveLength(1);
        const lostCase = casesOf(stream).find((entry) => entry.steps.includes("hook scenario lifecycle: FAILED"));
        expect(lostCase?.name).toBe("A refund is listed");
        const records = stream.flatMap((envelope) =>
          envelope.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" ? [JSON.parse(envelope.attachment.body) as { repeat?: { index: number } }] : []
        );
        expect(records.filter((record) => record.repeat?.index === 1)).toEqual([]);
      }
    );

    it("says which repetition was lost, in the outcome record", () => {
      const { envelopes } = repeated();
      const records = envelopes.flatMap((envelope) =>
        envelope.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" ? [JSON.parse(envelope.attachment.body) as { status: string; repeat?: { index: number; of: number }; reason?: string }] : []
      );
      expect(records.filter((record) => record.repeat !== undefined).map((record) => [record.status, record.repeat?.index, record.repeat?.of])).toEqual([
        ["passed", 0, 2],
        ["failed", 1, 2],
      ]);
      expect(records.filter((record) => record.reason === "worker-ended")).toHaveLength(1);
    });
  });

  it("writes only the hook's end when the worker had no file", () => {
    const rig = startMain();
    rig.formatter.workerEnded({ workerId: "3", error: lost });
    rig.formatter.finish({ success: false });
    expect(rig.sink.envelopes.filter((envelope) => envelope.testCase)).toEqual([]);
    expect(problemsIn(rig.sink.envelopes)).toEqual([]);
  });
});

describe("startWorkerMessages", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => resetEventBus());

  it("sends each scenario as one batch when it completes, and what is left when the worker ends", async () => {
    const main = startMain();
    const batches: Envelope[][] = [];
    const worker = startWorkerMessages({
      context: main.formatter.workerContext(),
      workerId: "3",
      send: (envelopes) => batches.push([...envelopes]),
      now: () => 1_700_000_005_000,
    });
    worker.adoptFeature("features/bills.feature", main.formatter.featureEnvelopes("features/bills.feature"));

    const script = scenario("features/bills.feature", 0, new Clock(), [OPEN, { definitionId: "def-bill" }]);
    const dispatcher = getEventDispatcher();
    let sentBefore = 0;
    for (const event of script.events) {
      await dispatcher.dispatch(event);
      if (event.type === "step.completed") {
        sentBefore = batches.length;
      }
    }
    // Nothing was sent while the scenario ran; its batch came with `scenario.completed`.
    expect(sentBefore).toBe(0);
    expect(batches).toHaveLength(1);
    expect(kindsOf(batches[0] as Envelope[])[0]).toBe("testCase");
    expect(batches[0]?.find((envelope) => envelope.testCaseStarted)?.testCaseStarted?.workerId).toBe("3");

    worker.finish();
    // A finished worker sends nothing more, and stops listening.
    expect(batches).toHaveLength(1);
    await dispatcher.dispatch(script.events[0] as never);
    expect(batches).toHaveLength(1);
  });
});
