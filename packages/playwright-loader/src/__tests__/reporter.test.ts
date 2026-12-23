import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FullConfig, FullResult, Suite, TestCase, TestResult, TestStep } from "@playwright/test/reporter";
import type { ScenarioView, ViewAttempt, ViewError, ViewItem } from "@autometa/messages/view";
import { describe, expect, it } from "vitest";

import AutometaReporter, { type AutometaReporterOptions } from "../reporter/index";
import { relativiserFor, viewErrorOf } from "../reporter/from-playwright";

/**
 * The reporter, driven by hand: fake `TestCase`, `TestResult` and `TestStep` objects, and a `write` that collects lines. The
 * reporter reads a test's view from the `_autometa-scenario` attachment (D-135 item 7), puts what Playwright captured of the
 * console under the step that was open (D-136 item 4), and draws a test with no view from the step tree (item 6).
 */

const here = dirname(fileURLToPath(import.meta.url));
/** What the standalone runtime prints for the cafe's failing scenario: `@autometa/messages`' golden (D-133). */
const golden = readFileSync(
  join(here, "..", "..", "..", "messages", "src", "terminal", "__tests__", "golden", "failing-scenario.txt"),
  "utf8"
).replace(/\r\n/gu, "\n");

const ROOT = "/work/cafe";
const FEATURE = "src/groups/api/orders/orders.feature";
const STEPS = "src/groups/api/orders/orders.steps.ts";
const STEPS_SOURCE = [
  ...Array.from({ length: 40 }, (_, index) => `// line ${index + 1}`),
  'Then("the order was accepted", ({ state, ensure }) => {',
  '  console.log("placed order", state.placed.status);',
  "  ensure(state.placed.status).toBe(200);",
  "});",
].join("\n");

/** The page `reference/technical/terminal-output.md`: the blocks of its "Under Playwright" section are what the reporter writes. */
const outputPage = readFileSync(
  join(here, "..", "..", "..", "..", "documentation", "website", "docs", "reference", "technical", "terminal-output.md"),
  "utf8"
).replace(/\r\n/gu, "\n");

const expectOnPage = (lines: readonly string[]): void => {
  const output = `${lines.join("\n")}\n`;
  expect(outputPage, `The page has no block with this output:\n${output}`).toContain(`\`\`\`text\n${output}\`\`\``);
};

const readSource = (file: string): string | undefined => (file === STEPS ? STEPS_SOURCE : undefined);

// ---- fakes: what Playwright's reporter API gives a reporter ------------------------------------------------------------

interface FakeStep {
  readonly title: string;
  readonly category?: string;
  readonly location?: { file: string; line: number; column: number };
  readonly error?: { message?: string; stack?: string; value?: string };
  readonly skipped?: boolean;
  readonly steps?: readonly FakeStep[];
}

/** A step, as Playwright makes one (`annotations` has a `skip` entry for a step that was skipped). */
const stepOf = (fake: FakeStep): TestStep =>
  ({
    title: fake.title,
    category: fake.category ?? "test.step",
    location: fake.location,
    error: fake.error,
    duration: 1,
    startTime: new Date(0),
    annotations: fake.skipped ? [{ type: "skip" }] : [],
    attachments: [],
    steps: (fake.steps ?? []).map(stepOf),
    titlePath: () => [fake.title],
  }) as unknown as TestStep;

interface FakeTest {
  readonly title: string;
  /** Between the file and the title: the `describe`s the test is in. */
  readonly describes?: readonly string[];
  readonly project?: string;
  readonly retries?: number;
  readonly outcome?: "skipped" | "expected" | "unexpected" | "flaky";
  readonly file?: string;
  /** What `test.skip(title, { annotation }, body)` declares. */
  readonly annotations?: ReadonlyArray<{ type: string; description?: string }>;
}

/** A test as `titlePath()` gives it: the root's empty title, the project, the file, the `describe`s, the title. */
const testOf = (fake: FakeTest): TestCase =>
  ({
    id: `${fake.project ?? ""}|${fake.file ?? "orders.entry.mjs"}|${fake.title}`,
    title: fake.title,
    titlePath: () => ["", fake.project ?? "", fake.file ?? "orders.entry.mjs", ...(fake.describes ?? []), fake.title],
    location: { file: `${ROOT}/specs/${fake.file ?? "orders.entry.mjs"}`, line: 1, column: 1 },
    retries: fake.retries ?? 0,
    expectedStatus: "passed",
    tags: [],
    annotations: [...(fake.annotations ?? [])],
    outcome: () => fake.outcome ?? "expected",
    parent: { project: () => ({ name: fake.project ?? "" }) },
  }) as unknown as TestCase;

interface FakeResult {
  readonly status?: TestResult["status"];
  readonly retry?: number;
  readonly duration?: number;
  readonly steps?: readonly FakeStep[];
  readonly view?: ScenarioView;
  readonly errors?: ReadonlyArray<{ message?: string; stack?: string; value?: string }>;
}

const resultOf = (fake: FakeResult = {}): TestResult =>
  ({
    status: fake.status ?? "passed",
    retry: fake.retry ?? 0,
    duration: fake.duration ?? 5,
    steps: (fake.steps ?? []).map(stepOf),
    attachments: fake.view
      ? [
          {
            name: "_autometa-scenario",
            contentType: "application/vnd.autometa.scenario-view+json",
            body: Buffer.from(JSON.stringify(fake.view)),
          },
        ]
      : [],
    errors: [...(fake.errors ?? [])],
    error: fake.errors?.[0],
    stdout: [],
    stderr: [],
    startTime: new Date(0),
  }) as unknown as TestResult;

const configOf = (projects: readonly string[]): FullConfig =>
  ({ configFile: `${ROOT}/playwright.config.ts`, rootDir: `${ROOT}/specs`, projects: projects.map((name) => ({ name })) }) as unknown as FullConfig;

const suiteOf = (tests: readonly TestCase[]): Suite => ({ allTests: () => [...tests] }) as unknown as Suite;

/** A reporter that collects what it writes, begun on `tests`. */
function start(tests: readonly TestCase[], options: Partial<AutometaReporterOptions> = {}) {
  const lines: string[] = [];
  const reporter = new AutometaReporter({ write: (line) => lines.push(line), color: false, root: ROOT, readSource, ...options });
  const projects = [...new Set(tests.map((test) => test.parent.project()?.name ?? ""))];
  reporter.onBegin(configOf(projects), suiteOf(tests));
  return { reporter, lines };
}

/** Runs a test the way Playwright reports it: begin, each top-level step begins and ends, then end. */
function run(
  reporter: AutometaReporter,
  test: TestCase,
  result: TestResult,
  between: (step: TestStep) => void = () => undefined
): void {
  reporter.onTestBegin(test, result);
  for (const step of result.steps) {
    reporter.onStepBegin(test, result, step);
    between(step);
    reporter.onStepEnd(test, result, step);
  }
  reporter.onTestEnd(test, result);
}

const text = (lines: readonly string[]): string => `${lines.join("\n")}\n`;

// ---- views --------------------------------------------------------------------------------------------------------------

const ENSURE_MESSAGE = ["ensure(received).toBe(expected)", "Expected values to be strictly equal", "", "Expected: 200", "Received: 201"].join("\n");

const frame = (text: string, file: string, line: number, framework: boolean) => ({ text, location: { file, line, column: 1 }, framework });

const ensureError: ViewError = {
  name: "EnsureError",
  message: ENSURE_MESSAGE,
  location: { file: STEPS, line: 43, column: 31 },
  frames: [
    frame("at _EnsureChainImpl.fail (packages/assertions/src/ensure.ts:1713:1)", "packages/assertions/src/ensure.ts", 1713, true),
    frame("at Object.fail (packages/assertions/src/ensure.ts:1673:5)", "packages/assertions/src/ensure.ts", 1673, true),
    frame("at assertToBe (packages/assertions/src/matchers/equality.ts:33:9)", "packages/assertions/src/matchers/equality.ts", 33, true),
    frame("at _EnsureChainImpl.toBe (packages/assertions/src/ensure.ts:1229:3)", "packages/assertions/src/ensure.ts", 1229, true),
    { text: `at Object.handler (${STEPS}:43:31)`, location: { file: STEPS, line: 43, column: 31 }, framework: false },
  ],
};

const itemOf = (overrides: Partial<ViewItem> & { text: string }): ViewItem => ({
  kind: "step",
  status: "passed",
  logs: [],
  attachments: [],
  ...overrides,
});

const attemptOf = (overrides: Partial<ViewAttempt> = {}): ViewAttempt => ({ attempt: 0, status: "passed", items: [], logs: [], ...overrides });

const viewOf = (overrides: Partial<ScenarioView> & { name: string }): ScenarioView => ({
  version: 1,
  feature: { keyword: "Feature", name: "Orders share what a scenario created", uri: FEATURE },
  keyword: "Scenario",
  tags: [],
  attempts: [attemptOf()],
  ...overrides,
});

const at = (line: number) => ({ file: FEATURE, line, column: 5 });
const featureStep = (title: string, line: number, extra: Partial<FakeStep> = {}): FakeStep => ({
  title,
  location: { file: `${ROOT}/${FEATURE}`, line, column: 5 },
  ...extra,
});

/** The cafe's failing scenario (D-133): the third of six steps fails. */
const cafeView = (): ScenarioView =>
  viewOf({
    name: "Steps share the order an earlier step placed",
    attempts: [
      attemptOf({
        status: "failed",
        durationMs: 48,
        items: [
          itemOf({ keyword: "Given ", text: "the customer is Maya", location: at(4) }),
          itemOf({ keyword: "When ", text: "the customer orders 2 latte", location: at(5) }),
          itemOf({ keyword: "Then ", text: "the order was accepted", status: "failed", location: at(6), error: ensureError }),
          itemOf({ keyword: "And ", text: "the order total is 8", status: "skipped", location: at(7) }),
          itemOf({ keyword: "And ", text: "the bill is 8", status: "skipped", location: at(8) }),
          itemOf({ keyword: "And ", text: 'the customer is still "Maya"', status: "skipped", location: at(9) }),
        ],
      }),
    ],
    outcome: { status: "failed", attempts: 1 },
  });

const cafeSteps: FakeStep[] = [
  featureStep("Given the customer is Maya", 4),
  featureStep("When the customer orders 2 latte", 5),
  featureStep("Then the order was accepted", 6, { error: { message: ENSURE_MESSAGE } }),
  featureStep("And the order total is 8", 7, { skipped: true }),
  featureStep("And the bill is 8", 8, { skipped: true }),
  featureStep('And the customer is still "Maya"', 9, { skipped: true }),
];

const passingView = (name: string, items: ViewItem[] = []): ScenarioView =>
  viewOf({
    name,
    feature: { keyword: "Feature", name: "Orders", uri: "orders.feature" },
    attempts: [attemptOf({ durationMs: 4, items })],
    outcome: { status: "passed", attempts: 1 },
  });

// ---- the tests ----------------------------------------------------------------------------------------------------------

describe("the reporter: how it sits beside the others", () => {
  it("prints to stdio, so Playwright adds no terminal reporter of its own", () => {
    expect(new AutometaReporter().printsToStdio()).toBe(true);
  });
});

describe("the reporter: a test with a view", () => {
  it("prints the cafe's failing scenario as the standalone runtime does, with the console under its step", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed" });
    const result = resultOf({ status: "failed", duration: 48, view: cafeView(), steps: cafeSteps });
    const { reporter, lines } = start([test]);

    // `console.log("placed order", 201)` while the third step is open: Playwright hands the reporter the chunk with its test.
    run(reporter, test, result, (step) => {
      if (step.title.startsWith("Then ")) {
        reporter.onStdOut("placed order 201\n", test, result);
      }
    });
    expect(lines).toEqual(golden.trimEnd().split("\n"));
  });

  it("reads the file of a failure that lies outside the root, named by an absolute path, for the code frame", () => {
    // A sibling package's shared steps: the relativiser leaves their path absolute, and the reporter reads it as it is.
    const sibling = mkdtempSync(join(tmpdir(), "autometa-reporter-"));
    try {
      const shared = join(sibling, "shared.steps.ts");
      writeFileSync(shared, STEPS_SOURCE);
      const failure: ViewError = {
        ...ensureError,
        location: { file: shared, line: 43, column: 31 },
        frames: [{ text: `at Object.handler (${shared}:43:31)`, location: { file: shared, line: 43, column: 31 }, framework: false }],
      };
      const view = viewOf({
        name: "Steps share the order an earlier step placed",
        attempts: [
          attemptOf({
            status: "failed",
            items: [itemOf({ keyword: "Then ", text: "the order was accepted", status: "failed", location: at(6), error: failure })],
          }),
        ],
        outcome: { status: "failed", attempts: 1 },
      });
      const test = testOf({ title: "Steps share the order an earlier step placed" });
      const result = resultOf({ status: "failed", duration: 48, view, steps: [featureStep("Then the order was accepted", 6)] });
      const lines: string[] = [];
      // No `readSource`: the reporter's own reader is what is under test.
      const reporter = new AutometaReporter({ write: (line) => lines.push(line), color: false, root: ROOT });
      reporter.onBegin(configOf([""]), suiteOf([test]));
      run(reporter, test, result);
      expect(text(lines)).toContain("ensure(state.placed.status).toBe(200);");
    } finally {
      rmSync(sibling, { recursive: true, force: true });
    }
  });

  it("joins a line that arrived in two chunks, and splits a chunk of two lines into two entries", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed" });
    const result = resultOf({ status: "failed", duration: 48, view: cafeView(), steps: cafeSteps });
    const { reporter, lines } = start([test]);
    run(reporter, test, result, (step) => {
      if (step.title.startsWith("Then ")) {
        reporter.onStdOut("placed ", test, result);
        reporter.onStdOut("order 201\nsecond line\n", test, result);
      }
    });
    const at = lines.indexOf("        placed order 201");
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at, at + 3)).toEqual(["        placed order 201", "        second line", ""]);
  });

  it("shows a console line of a scenario that passed under a dim line naming its step, and a stderr line as a warning", () => {
    const test = testOf({ title: "Pays by card" });
    const result = resultOf({
      view: passingView("Pays by card", [
        itemOf({ keyword: "Given ", text: "the till opens", location: { file: "orders.feature", line: 4 } }),
        itemOf({ keyword: "When ", text: "the card is read", location: { file: "orders.feature", line: 5 } }),
      ]),
      steps: [
        { title: "Given the till opens", location: { file: `${ROOT}/orders.feature`, line: 4, column: 5 } },
        { title: "When the card is read", location: { file: `${ROOT}/orders.feature`, line: 5, column: 5 } },
      ],
    });
    const { reporter, lines } = start([test]);
    run(reporter, test, result, (step) => {
      if (step.title.startsWith("Given ")) {
        reporter.onStdOut("seen now\n", test, result);
      } else {
        reporter.onStdErr("low on change\n", test, result);
      }
    });
    expect(lines).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: Pays by card (4 ms)",
      "    Given the till opens",
      "        seen now",
      "    When the card is read",
      "        warn  low on change",
    ]);
  });

  it("writes what a step printed as its text: Playwright's workers colour the values a console line has", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed" });
    const result = resultOf({ status: "failed", duration: 48, view: cafeView(), steps: cafeSteps });
    const { reporter, lines } = start([test]);
    run(reporter, test, result, (step) => {
      if (step.title.startsWith("Then ")) {
        reporter.onStdOut("placed order \u001b[33m201\u001b[39m\n", test, result);
      }
    });
    expect(lines).toEqual(golden.trimEnd().split("\n"));
  });

  it("writes a chunk that belongs to no test through at once, in the order it came", () => {
    const test = testOf({ title: "Pays by card" });
    const { reporter, lines } = start([test]);
    reporter.onStdOut("starting the fake till\n");
    reporter.onStdErr("a warning from a global setup\n");
    expect(lines).toEqual(["starting the fake till", "a warning from a global setup"]);
  });

  it("names the project after the scenario when the run has more than one", () => {
    const chromium = testOf({ title: "Pays by card", project: "chromium" });
    const firefox = testOf({ title: "Pays by card", project: "firefox" });
    const { reporter, lines } = start([chromium, firefox]);
    run(reporter, chromium, resultOf({ view: passingView("Pays by card") }));
    run(reporter, firefox, resultOf({ view: passingView("Pays by card") }));
    expect(lines).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: Pays by card [chromium] (4 ms)",
      "  ✓ Scenario: Pays by card [firefox] (4 ms)",
    ]);
    expectOnPage(lines);
  });

  it("names no project when the run has one", () => {
    const test = testOf({ title: "Pays by card", project: "chromium" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ view: passingView("Pays by card") }));
    expect(lines).toEqual(["Feature: Orders", "  ✓ Scenario: Pays by card (4 ms)"]);
  });

  it("holds a failed attempt that Playwright will retry, and prints the retry's block with the earlier one as a dim line", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed", retries: 1, outcome: "flaky" });
    const first = resultOf({ status: "failed", retry: 0, view: cafeView(), steps: cafeSteps });
    const passed = viewOf({
      name: "Steps share the order an earlier step placed",
      attempts: [attemptOf({ durationMs: 3, items: [itemOf({ keyword: "Given ", text: "the customer is Maya", location: at(4) })] })],
      outcome: { status: "passed", attempts: 1 },
    });
    const second = resultOf({ status: "passed", retry: 1, view: passed });
    const { reporter, lines } = start([test]);

    run(reporter, test, first);
    expect(lines, "nothing is printed for an attempt Playwright is about to retry").toEqual([]);
    run(reporter, test, second);
    expect(lines).toEqual([
      "Feature: Orders share what a scenario created",
      "  ✓ Scenario: Steps share the order an earlier step placed (flaky: passed on attempt 2 of 2) (3 ms)",
      "    attempt 1 failed: ensure(received).toBe(expected)",
    ]);
    expectOnPage(lines);
  });

  it("prints a retry that failed again as its own block, with the earlier attempt as one dim line", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed", retries: 1, outcome: "unexpected" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "failed", retry: 0, view: cafeView(), steps: cafeSteps }));
    run(reporter, test, resultOf({ status: "failed", retry: 1, view: cafeView(), steps: cafeSteps }));
    expect(lines.slice(0, 3)).toEqual([
      "Feature: Orders share what a scenario created",
      "  ✗ Scenario: Steps share the order an earlier step placed (48 ms)",
      "    attempt 1 failed: ensure(received).toBe(expected)",
    ]);
    expect(lines.filter((line) => line.includes("Then the order was accepted"))).toHaveLength(1);
  });

  it("says a scenario timed out, whatever the view says", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed", outcome: "unexpected" });
    const stuck = viewOf({
      name: "Steps share the order an earlier step placed",
      attempts: [attemptOf({ items: [itemOf({ keyword: "Given ", text: "the customer is Maya", location: at(4) })] })],
    });
    const { reporter, lines } = start([test]);
    run(
      reporter,
      test,
      resultOf({ status: "timedOut", duration: 500, view: stuck, errors: [{ message: "\u001b[31mTest timeout of 500ms exceeded.\u001b[39m" }] })
    );
    expect(lines.join("\n")).toContain("✗ Scenario: Steps share the order an earlier step placed (");
    expect(lines.join("\n")).toContain("Test timeout of 500ms exceeded.");
  });
});

describe("the reporter: a test with no view", () => {
  const PLAIN = "plain.spec.ts";
  const plain = (extra: Partial<FakeTest> = {}): TestCase => testOf({ title: "takes cash", describes: ["Till"], file: PLAIN, ...extra });
  const at5 = { file: `${ROOT}/specs/${PLAIN}`, line: 5, column: 5 };
  const at6 = { file: `${ROOT}/specs/${PLAIN}`, line: 6, column: 5 };

  it("draws the step tree in the same layout, with no keywords", () => {
    const test = plain();
    const result = resultOf({
      status: "failed",
      duration: 12,
      steps: [
        { title: "Before Hooks", category: "hook" },
        { title: "open the till", location: at5 },
        {
          title: "take the cash",
          location: at6,
          error: {
            message: "Error: no cash\n\nExpected: 2\nReceived: 1",
            stack: `Error: no cash\n    at ${ROOT}/specs/${PLAIN}:7:9`,
          },
        },
        { title: "After Hooks", category: "hook" },
      ],
      errors: [{ message: "Error: no cash\n\nExpected: 2\nReceived: 1" }],
    });
    const { reporter, lines } = start([test]);
    run(reporter, test, result);
    expect(text(lines)).toBe(
      [
        "Till",
        "  ✗ takes cash (12 ms)",
        "    ✓ open the till",
        "    ✗ take the cash  specs/plain.spec.ts:6",
        "        Error: no cash",
        "",
        "        Expected: 2",
        "        Received: 1",
        "",
        "        specs/plain.spec.ts:7:9",
        "",
      ].join("\n")
    );
    expectOnPage(lines.map((line) => line).slice(0, lines.length));
  });

  it("prints a test that passed as one line under its file when it is in no describe", () => {
    const test = testOf({ title: "adds up", file: PLAIN });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ duration: 3 }));
    expect(lines).toEqual(["plain.spec.ts", "  ✓ adds up (3 ms)"]);
  });

  it("draws a test Playwright skipped without running it", () => {
    const test = testOf({ title: "adds up", file: PLAIN, outcome: "skipped" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "skipped", duration: 0 }));
    expect(lines).toEqual(["plain.spec.ts", "  ○ adds up"]);
  });

  it.each([
    ["counts a scenario the tag filter left out as not selected, and lists none of it", false, []],
    ["lists it when the reporter is asked to", true, ["plain.spec.ts", "  ○ adds up (not selected)"]],
  ])("%s", (_label, notSelected, listed) => {
    const test = testOf({
      title: "adds up",
      file: PLAIN,
      outcome: "skipped",
      annotations: [{ type: "skip", description: "tag-filter" }, { type: "skip" }],
    });
    const { reporter, lines } = start([test], { notSelected });
    run(reporter, test, resultOf({ status: "skipped", duration: 0 }));
    reporter.onEnd({ status: "passed", duration: 5 } as FullResult);
    expect(lines).toEqual([...listed, "Total: 0 | Not selected: 1 | Duration: 5 ms"]);
  });

  it("says why a scenario was skipped by test.skipTag, and counts it as skipped", () => {
    const test = testOf({
      title: "adds up",
      file: PLAIN,
      outcome: "skipped",
      annotations: [{ type: "skip", description: "skip-tag" }, { type: "skip" }],
    });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "skipped", duration: 0 }));
    reporter.onEnd({ status: "passed", duration: 5 } as FullResult);
    expect(lines).toEqual(["plain.spec.ts", "  ○ adds up (skipped: skip-tag)", "Total: 1 | Skipped: 1 | Duration: 5 ms"]);
  });

  it("names the project after the test when the run has more than one", () => {
    const chromium = testOf({ title: "adds up", file: PLAIN, project: "chromium" });
    const firefox = testOf({ title: "adds up", file: PLAIN, project: "firefox" });
    const { reporter, lines } = start([chromium, firefox]);
    run(reporter, chromium, resultOf({ duration: 3 }));
    expect(lines).toEqual(["plain.spec.ts", "  ✓ adds up [chromium] (3 ms)"]);
  });

  describe("hooks", () => {
    const own = `${ROOT}/node_modules/@autometa/suite-tree/dist/index.js`;
    const mine = { file: `${ROOT}/suite.ts`, line: 6, column: 1 };
    const given = { title: "Given the till is open", location: { file: `${ROOT}/${FEATURE}`, line: 4, column: 5 } };

    it("shows a hook the user wrote when it has something to show, and hides Autometa's own, console lines or not", () => {
      const test = plain();
      const result = resultOf({
        status: "failed",
        steps: [
          { title: "Before", location: { file: own, line: 10, column: 1 } },
          { title: "Before: open the till", location: mine },
          given,
          { title: "After", location: { file: own, line: 20, column: 1 }, error: { message: "Error: closing failed" } },
        ],
      });
      const { reporter, lines } = start([test]);
      run(reporter, test, result, (step) => {
        // Both hooks wrote to the console; the user's is theirs to see.
        if (step.title === "Before" || step.title === "Before: open the till") {
          reporter.onStdOut(`from ${step.title}\n`, test, result);
        }
      });
      const shown = lines.join("\n");
      expect(shown).toContain("Before: open the till");
      expect(shown).toContain("from Before: open the till");
      expect(shown).not.toContain("from Before\n");
      expect(shown).not.toMatch(/Before$/mu);
      // An After hook of Autometa's own that failed is always shown.
      expect(shown).toContain("✗ After");
      expect(shown).toContain("closing failed");
    });

    it("tells Autometa's own hooks from the user's by their name and their place", async () => {
      const { isOwnHook } = await import("../reporter/from-playwright");
      const tell = (text: string, file: string | undefined): boolean =>
        isOwnHook({ text, ...(file === undefined ? {} : { location: { file, line: 1 } }) }, ROOT);
      expect(tell("Before", `${ROOT}/node_modules/@autometa/suite-tree/dist/index.js`)).toBe(true);
      expect(tell("Before", undefined)).toBe(true);
      expect(tell("Before", "suite.ts")).toBe(false);
      expect(tell("Before: open the till", `${ROOT}/node_modules/@autometa/suite-tree/dist/index.js`)).toBe(false);
    });
  });

  it("draws a test that timed out with Playwright's own message", () => {
    const test = plain({ outcome: "unexpected" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "timedOut", duration: 500, errors: [{ message: "\u001b[31mTest timeout of 500ms exceeded.\u001b[39m" }] }));
    expect(lines.join("\n")).toContain("✗ takes cash (500 ms)");
    expect(lines.join("\n")).toContain("Test timeout of 500ms exceeded.");
    expect(lines.join("\n")).not.toContain("\u001b");
  });
});

describe("the reporter: every failure a test has", () => {
  const PLAIN = "plain.spec.ts";
  const plain = (): TestCase => testOf({ title: "takes cash", describes: ["Till"], file: PLAIN, outcome: "unexpected" });
  const at = (line: number) => ({ file: `${ROOT}/specs/${PLAIN}`, line, column: 5 });

  it("names a value that was thrown and is no Error, which has no message or stack", () => {
    const test = plain();
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "failed", errors: [{ value: "connection refused" }] }));
    expect(lines.join("\n")).toContain("connection refused");
  });

  it("prints every soft assertion that failed outside a step, each once", () => {
    const test = plain();
    const { reporter, lines } = start([test]);
    const soft = (title: string, line: number, message: string): FakeStep => ({
      title,
      category: "expect",
      location: at(line),
      error: { message },
    });
    run(
      reporter,
      test,
      resultOf({
        status: "failed",
        steps: [
          soft('Expect "toBe"', 5, "Error: expected 1 to be 2"),
          soft('Expect "toBe"', 6, "Error: expected 3 to be 4"),
          soft('Expect "toBe"', 7, "Error: expected 5 to be 6"),
        ],
        errors: [{ message: "Error: expected 1 to be 2" }, { message: "Error: expected 3 to be 4" }, { message: "Error: expected 5 to be 6" }],
      })
    );
    const out = lines.join("\n");
    for (const message of ["expected 1 to be 2", "expected 3 to be 4", "expected 5 to be 6"]) {
      expect(out.split(message)).toHaveLength(2);
    }
  });

  it("prints a second failure no step shows, such as a teardown's, after the first", () => {
    const test = plain();
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "failed", errors: [{ message: "Error: the body failed" }, { message: "Error: the teardown failed" }] }));
    const out = lines.join("\n");
    expect(out).toContain("the body failed");
    expect(out).toContain("the teardown failed");
  });
});

describe("the reporter: what Playwright's failure does not overwrite", () => {
  const noVerdict = (status: "inconclusive" | "judge-error" | "budget-exceeded") =>
    viewOf({
      name: "Judged",
      attempts: [attemptOf({ status, durationMs: 9, items: [itemOf({ keyword: "Then ", text: "the answer is fair", status: "failed", location: at(6) })] })],
      outcome: { status, attempts: 1 },
    });

  it("keeps a no-verdict status the executor fails the host test with, and counts it as its own", () => {
    for (const [status, label] of [
      ["inconclusive", "Inconclusive"],
      ["judge-error", "Judge error"],
      ["budget-exceeded", "Budget exceeded"],
    ] as const) {
      const test = testOf({ title: "Judged", outcome: "unexpected" });
      const { reporter, lines } = start([test]);
      run(reporter, test, resultOf({ status: "failed", view: noVerdict(status), errors: [{ message: "Error: inconclusive" }] }));
      reporter.onEnd({ status: "failed", startTime: new Date(0), duration: 5 });
      expect(lines.join("\n")).toMatch(new RegExp(`\\[${status}\\]`, "u"));
      expect(lines[lines.length - 1]).toBe(`Total: 1 | ${label}: 1 | Duration: 5 ms`);
    }
  });

  it("lets a separate host failure override it: a timeout is a failure", () => {
    const test = testOf({ title: "Judged", outcome: "unexpected" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "timedOut", view: noVerdict("inconclusive"), errors: [{ message: "Test timeout of 500ms exceeded." }] }));
    reporter.onEnd({ status: "failed", startTime: new Date(0), duration: 5 });
    expect(lines.join("\n")).not.toContain("[inconclusive]");
    expect(lines[lines.length - 1]).toBe("Total: 1 | Failed: 1 | Duration: 5 ms");
  });

  it("renders and counts a test.fail() that passed as a failure that says it was expected to fail", () => {
    const test = testOf({ title: "adds up", file: "plain.spec.ts", outcome: "unexpected" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "passed", duration: 3, steps: [{ title: "add", location: { file: `${ROOT}/specs/plain.spec.ts`, line: 5, column: 5 } }] }));
    reporter.onEnd({ status: "failed", startTime: new Date(0), duration: 5 });
    expect(lines.join("\n")).toContain("✗ adds up");
    expect(lines.join("\n")).toContain("Expected to fail, but passed");
    expect(lines[lines.length - 1]).toBe("Total: 1 | Failed: 1 | Duration: 5 ms");
  });
});

describe("the reporter: where a stack frame says a file is", () => {
  const frames = (stack: string, root: string) => viewErrorOf({ message: "Error: boom", stack }, relativiserFor(root)).frames;

  it("reads a file URL with a drive letter as a Windows path, and the project's files as relative to the root", () => {
    const [frame] = frames("Error: boom\n    at file:///C:/repo/specs/plain.spec.ts:4:2", "C:/repo");
    expect(frame?.location).toEqual({ file: "specs/plain.spec.ts", line: 4, column: 2 });
    const [named] = frames("Error: boom\n    at run (file:///C:/repo/specs/plain.spec.ts:4:2)", "C:\\repo");
    expect(named?.location?.file).toBe("specs/plain.spec.ts");
    expect(named?.text).toBe("at run (specs/plain.spec.ts:4:2)");
  });

  it("decodes the percent escapes of a file URL, a space among them", () => {
    const [frame] = frames("Error: boom\n    at file:///work/my%20project/specs/a.spec.ts:3:1", "/work/my project");
    expect(frame?.location?.file).toBe("specs/a.spec.ts");
  });

  it("leaves a plain path, with a space in it, as it is", () => {
    const [frame] = frames("Error: boom\n    at /work/my project/specs/a.spec.ts:3:1", "/work/my project");
    expect(frame?.location?.file).toBe("specs/a.spec.ts");
  });
});

describe("the reporter: the end of the run", () => {
  const end = (reporter: AutometaReporter, status: FullResult["status"], duration: number): void => {
    void reporter.onEnd({ status, startTime: new Date(0), duration });
  };

  it("counts a scenario a quarantine entry holds as held, not as failed: the executor ends its host test skipped", () => {
    const held = testOf({ title: "Steps share the order an earlier step placed", outcome: "skipped" });
    const { reporter, lines } = start([held]);
    const view = cafeView();
    const quarantined: ScenarioView = {
      ...view,
      outcome: { status: "failed", attempts: 1, quarantine: { state: "held", reason: "the till is flaky", owner: "payments", since: "2026-12-01" } },
    };
    run(reporter, held, resultOf({ status: "skipped", view: quarantined, steps: cafeSteps }));
    end(reporter, "passed", 50);
    expect(lines.join("\n")).toContain("quarantined: the till is flaky, payments, since 2026-12-01");
    // Held is not silent: the failing step and its error are under the mark, as for a failure.
    expect(lines.join("\n")).toContain("✗ Then the order was accepted");
    expect(lines.join("\n")).toContain("Expected values to be strictly equal");
    expect(lines[lines.length - 1]).toBe("Total: 1 | Held: 1 | Duration: 50 ms");
  });

  it("writes the standalone summary line with Playwright's totals and duration", () => {
    const passed = testOf({ title: "one" });
    const failed = testOf({ title: "two", outcome: "unexpected" });
    const skipped = testOf({ title: "three", outcome: "skipped" });
    const flaky = testOf({ title: "four", retries: 1, outcome: "flaky" });
    const { reporter, lines } = start([passed, failed, skipped, flaky]);
    run(reporter, passed, resultOf({ view: passingView("one") }));
    run(reporter, failed, resultOf({ status: "failed", view: cafeView(), steps: cafeSteps }));
    run(reporter, skipped, resultOf({ status: "skipped" }));
    run(reporter, flaky, resultOf({ status: "failed", retry: 0, view: cafeView(), steps: cafeSteps }));
    run(reporter, flaky, resultOf({ status: "passed", retry: 1, view: passingView("four") }));
    end(reporter, "failed", 1234);
    expect(lines[lines.length - 1]).toBe("Total: 4 | Passed: 2 | Failed: 1 | Skipped: 1 | Duration: 1.23 s");
  });

  it("counts a scenario that ended pending as pending, as the standalone runtime does, though Playwright calls it skipped", () => {
    const test = testOf({ title: "Waits for the menu", outcome: "skipped" });
    const waiting = viewOf({
      name: "Waits for the menu",
      attempts: [attemptOf({ status: "pending", reason: "waiting for the menu" })],
      outcome: { status: "pending", attempts: 1 },
    });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "skipped", view: waiting }));
    end(reporter, "passed", 5);
    expect(lines[lines.length - 1]).toBe("Total: 1 | Pending: 1 | Duration: 5 ms");
  });

  it("prints an attempt held for a retry that never came, so a stopped run does not lose a failure", () => {
    const test = testOf({ title: "Steps share the order an earlier step placed", retries: 1, outcome: "unexpected" });
    const { reporter, lines } = start([test]);
    run(reporter, test, resultOf({ status: "failed", retry: 0, view: cafeView(), steps: cafeSteps }));
    expect(lines).toEqual([]);
    end(reporter, "interrupted", 10);
    expect(lines.join("\n")).toContain("✗ Scenario: Steps share the order an earlier step placed");
  });

  it("reports an error outside any test", () => {
    const { reporter, lines } = start([]);
    reporter.onError({ message: "Error: global setup failed", stack: "Error: global setup failed\n    at setup (/work/cafe/setup.ts:3:9)" });
    expect(lines.join("\n")).toContain("global setup failed");
  });
});
