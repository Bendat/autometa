import { beforeAll, describe, expect, it } from "vitest";

import {
  errorEvents,
  failureOf,
  journalFor,
  runFixture,
  runnerTimeoutOf,
  scenario,
  scopesThatRan,
  type FixtureRun,
  type FixtureRunner,
} from "./run-fixture";

// Scenarios that fail on purpose (tagged @expected-failure in the features).
// Anything else that fails is a regression.
const EXPECTED_FAILURES = [
  "A failing After hook does not stop the hooks after it",
  "Several failing After hooks are reported together",
  "A failing Before hook stops the scenario but not its teardown",
  "Every AfterStep hook runs when one of them fails",
  "A failing AfterStep hook does not hide the step's own error",
  "A step that overruns its own timeout fails and is named",
  "The scenario timeout bounds a step without a timeout of its own",
  "A step timeout longer than the scenario timeout does not extend it",
  "A hook that overruns its own timeout fails and is named",
  "A timed-out After hook does not stop the hooks after it",
  "A step with failing soft checks runs to its end and lists every failure",
  "A hard assertion in the same step is listed after the soft failures",
  "A precondition error in the step is listed after the soft failures",
  "A block of hard assertions inside ensure.all is collected and reported once",
  "A failed matcher value prints readably in the step failure",
  "A repair job that never completes fails with its last status and the attempt count",
  "A status check that keeps failing is reported with its last error",
  "A soft eventually failure is collected with the other soft checks",
  "A promise that rejects fails resolves and names the rejection",
  "A forgotten await fails the step, naming the matcher and the line",
  "A forgotten resolves is caught even when the check would have failed",
  "A step that times out stops the eventually that was still polling",
].sort();

// How each runner words its own (scenario-level) timeout.
const RUNNER_TIMEOUT_MESSAGE: Record<FixtureRunner, RegExp> = {
  vitest: /Test timed out in 1500ms/,
  jest: /Exceeded timeout of 1500 ms for a test/,
};

// The feature files, by the name a feature hook is given (`feature.name`), and the rules of the two that have any.
const FEATURES = [
  "Every After hook runs, and every failure is reported",
  "Async assertions wait for the system, and a forgotten await is caught",
  "Tag-filtered hooks",
  "Feature and rule teardown keeps going after a failure",
  "Soft assertions fail the step at its end, and list every failure",
  "Per-step and per-hook timeouts",
];
const HOOK_TAGS_FEATURE = "Tag-filtered hooks";
const SCOPE_TEARDOWN_FEATURE = "Feature and rule teardown keeps going after a failure";
const BILLING_RULE = "Rule tags are inherited by the scenarios in the rule";
const TEARDOWN_RULES = ["Rule teardown", "Another rule"];

/**
 * Runs the fixture features once through `runner` and checks what users can
 * observe: scenario status, error messages, and the order hooks ran in.
 */
export function describeHookSemantics(runner: FixtureRunner): void {
  describe(`hook semantics through the ${runner} runner`, () => {
    let run: FixtureRun;

    beforeAll(async () => {
      run = await runFixture(runner);
    }, 300_000);

    it("runs every scenario, and only the @expected-failure ones fail", () => {
      expect(run.scenarios).toHaveLength(44);
      const failed = run.scenarios
        .filter((outcome) => outcome.status === "failed")
        .map((outcome) => outcome.title)
        .sort();
      expect(failed).toEqual(EXPECTED_FAILURES);
      expect(run.exitCode).not.toBe(0);
    });

    describe("tag-filtered hooks (features/hook-tags.feature)", () => {
      // Each of these scenarios asserts, in its own Then step, exactly which
      // BeforeScenario hooks ran. They pass only if the filtering is right.
      it.each([
        "An untagged scenario only gets the untagged hooks",
        "A scenario tag selects the hooks that ask for it",
        "A tag expression can exclude a scenario",
        "Several tag entries mean any one of them",
        "Step hooks are filtered by the same tags",
        "Step hooks do not run for scenarios without their tag",
        "Example tags select hooks per example row (EU)",
        "Example tags select hooks per example row (US)",
        "A scenario inside a tagged rule gets the rule's hooks",
        "Rule and scenario tags combine",
      ])("passes: %s", (title) => {
        expect(scenario(run, title).status).toBe("passed");
      });

      it("never runs a tagged hook for a scenario without the tag", () => {
        expect(journalFor(run, "An untagged scenario only gets the untagged hooks")).toEqual([
          "always",
        ]);
        expect(scopesThatRan(run, "seed").sort()).toEqual([
          "A scenario tag selects the hooks that ask for it",
          "A tag expression can exclude a scenario",
          "Rule and scenario tags combine",
        ]);
        expect(scopesThatRan(run, "seed-writable").sort()).toEqual([
          "A scenario tag selects the hooks that ask for it",
          "Rule and scenario tags combine",
        ]);
        expect(scopesThatRan(run, "staff")).toEqual(["Several tag entries mean any one of them"]);
        expect(scopesThatRan(run, "eu-only")).toEqual([
          "Example tags select hooks per example row (EU)",
        ]);
      });

      it("tells a step hook which step it runs for: its keyword as written, its text and its line", () => {
        expect(journalFor(run, "Step hooks are filtered by the same tags")).toEqual([
          "always",
          "trace: Given a first step (line 29)",
          "trace: And a second step (line 30)",
          "trace: Then the trace hook ran before each of the 3 steps (line 31)",
        ]);
      });

      it("gives a row of an outline its index in its own Examples table and its cells", () => {
        // Both rows are the first of their table, so both are index 0.
        expect(journalFor(run, "Example tags select hooks per example row (EU)")).toContain(
          'example row 0: {"region":"EU","hooks":"always, eu-only"}'
        );
        expect(journalFor(run, "Example tags select hooks per example row (US)")).toContain(
          'example row 0: {"region":"US","hooks":"always"}'
        );
        // A scenario that is not a row has no `example`, so only the two rows recorded one.
        const rows = run.journal.filter((entry) => entry.name.startsWith("example row "));
        expect(rows.map((entry) => entry.scope).sort()).toEqual([
          "Example tags select hooks per example row (EU)",
          "Example tags select hooks per example row (US)",
        ]);
      });

      it("runs an untagged hook for every scenario in every feature", () => {
        expect(scopesThatRan(run, "always").sort()).toEqual(
          run.scenarios
            .map((outcome) => outcome.title.replace(/ \[Example .*\]$/, ""))
            .sort()
        );
      });

      it("filters feature hooks by the feature's Gherkin tags, once per feature file", () => {
        // Each feature file runs the untagged hook once, for its own feature; only one feature carries @hook-tags.
        expect(scopesThatRan(run, "feature: always").sort()).toEqual([...FEATURES].sort());
        for (const feature of FEATURES) {
          expect(journalFor(run, feature).filter((name) => name === "feature: always")).toHaveLength(1);
        }
        expect(scopesThatRan(run, "feature: hook-tags")).toEqual([HOOK_TAGS_FEATURE]);
        expect(scopesThatRan(run, "feature: never")).toEqual([]);
      });

      it("filters rule hooks by the rule's tags, once per rule and never for a scenario outside a rule", () => {
        // "rule: billing" asks for @billing, which only the Rule declares; its two scenarios share one run of the hook.
        expect(journalFor(run, BILLING_RULE).filter((name) => name === "rule: billing")).toHaveLength(1);
        expect(scopesThatRan(run, "rule: billing")).toEqual([BILLING_RULE]);
        expect(scopesThatRan(run, "rule: never")).toEqual([]);
        // The untagged rule hook runs for each of the three rules, and for no scenario outside them.
        expect(scopesThatRan(run, "rule: always").sort()).toEqual([BILLING_RULE, ...TEARDOWN_RULES].sort());
        for (const rule of [BILLING_RULE, ...TEARDOWN_RULES]) {
          expect(journalFor(run, rule).filter((name) => name === "rule: always")).toHaveLength(1);
        }
      });

      it("gives a rule hook the rule's own tags and its feature's", () => {
        expect(journalFor(run, BILLING_RULE)).toContain("rule tags: @billing @hook-tags");
      });
    });

    describe("After hooks (features/after-hooks.feature)", () => {
      it("runs After hooks from the highest order to the lowest", () => {
        const title = "Teardown runs from the highest order to the lowest";
        expect(scenario(run, title).status).toBe("passed");
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: a resource is acquired",
          "outcome: passed",
          "save screenshot",
          "release resource",
        ]);
      });

      it("keeps running After hooks when one throws, and reports that error as thrown", () => {
        const title = "A failing After hook does not stop the hooks after it";
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: a resource is acquired",
          "outcome: passed",
          "save screenshot",
          "flaky cleanup (threw)",
          "release resource",
        ]);
        expect(failureOf(run, title)).toContain("flaky cleanup failed: database busy");
        expect(failureOf(run, title)).not.toContain("Multiple errors");
      });

      it("combines several After hook failures into one error", () => {
        const title = "Several failing After hooks are reported together";
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: a resource is acquired",
          "outcome: passed",
          "save screenshot",
          "upload report (threw)",
          "flaky cleanup (threw)",
          "release resource",
        ]);
        expect(failureOf(run, title)).toContain(
          "Multiple errors occurred while running teardown hooks"
        );
        // The runner prints only the combined message; each failure is still
        // emitted as an error event (see src/hook-errors.events.ts).
        expect(errorEvents(run, title)).toEqual([
          "upload report failed: storage unavailable",
          "flaky cleanup failed: database busy",
        ]);
      });

      it("stops at the first failing Before hook but still runs the After hooks", () => {
        const title = "A failing Before hook stops the scenario but not its teardown";
        expect(journalFor(run, title)).toEqual([
          "always",
          "broken setup (threw)",
          "outcome: failed (broken setup failed: fixture missing)",
          "save screenshot",
          "release resource",
        ]);
        expect(failureOf(run, title)).toContain("broken setup failed: fixture missing");
      });

      it("runs every AfterStep hook when one throws", () => {
        const title = "Every AfterStep hook runs when one of them fails";
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: a resource is acquired",
          "flaky step cleanup (threw)",
          "step audit: passed",
          "outcome: failed (flaky step cleanup failed: socket closed)",
          "save screenshot",
          "release resource",
        ]);
        expect(failureOf(run, title)).toContain("flaky step cleanup failed: socket closed");
      });
    });

    describe("a failing step and a failing AfterStep hook", () => {
      it("reports the step's error first and the hook's error with it", () => {
        const title = "A failing AfterStep hook does not hide the step's own error";
        const failure = failureOf(run, title);
        expect(failure).toContain("handler failed: order 42 not found");
        expect(failure).toContain("cleanup after the step failed: connection reset");
        expect(failure.indexOf("handler failed")).toBeLessThan(failure.indexOf("cleanup after the step failed"));
      });

      it("tells the AfterStep hooks that the step failed, and what it threw, and the After hooks the same", () => {
        expect(journalFor(run, "A failing AfterStep hook does not hide the step's own error")).toEqual([
          "always",
          "step: this step fails and its AfterStep hook fails too",
          "cleanup after a failed step (threw)",
          "step outcome: failed (handler failed: order 42 not found)",
          "outcome: failed (handler failed: order 42 not found)",
          "save screenshot",
          "release resource",
        ]);
      });
    });

    describe("feature and rule teardown (features/scope-teardown.feature)", () => {
      it("runs every AfterRule hook for each rule when one throws", () => {
        for (const rule of TEARDOWN_RULES) {
          expect(journalFor(run, rule)).toEqual([
            "rule: always",
            "rule: flaky teardown (threw)",
            "rule: close connection",
          ]);
        }
      });

      it("runs every AfterFeature hook when one throws", () => {
        expect(journalFor(run, SCOPE_TEARDOWN_FEATURE)).toEqual([
          "feature: always",
          "feature: flaky teardown (threw)",
          "feature: close connection",
        ]);
      });

      it("runs a feature's hooks around its rules' hooks and its scenarios", () => {
        // One feature file runs its scenarios, rules and hooks in sequence, so the journal of that file is in order.
        // Scenario titles are left out; each rule is torn down before the next one is set up.
        const scopes = new Set([SCOPE_TEARDOWN_FEATURE, ...TEARDOWN_RULES]);
        const hooks = run.journal
          .filter((entry) => scopes.has(entry.scope))
          .map((entry) => `${entry.scope}: ${entry.name}`);
        expect(hooks).toEqual([
          `${SCOPE_TEARDOWN_FEATURE}: feature: always`,
          "Rule teardown: rule: always",
          "Rule teardown: rule: flaky teardown",
          "Rule teardown: rule: close connection",
          "Another rule: rule: always",
          "Another rule: rule: flaky teardown",
          "Another rule: rule: close connection",
          `${SCOPE_TEARDOWN_FEATURE}: feature: flaky teardown`,
          `${SCOPE_TEARDOWN_FEATURE}: feature: close connection`,
        ]);
      });

      it("reports the teardown failures against the suite, not the scenarios", () => {
        expect(scenario(run, "A scenario that passes before the rule is torn down").status).toBe(
          "passed"
        );
        expect(scenario(run, "A scenario in a second rule").status).toBe("passed");

        const suite = run.suites.find((candidate) => candidate.file === "scope-teardown.feature");
        expect(suite?.status).toBe("failed");

        const reported = `${run.output}\n${suite?.message ?? ""}`;
        expect(reported).toContain(`feature teardown failed for "${SCOPE_TEARDOWN_FEATURE}"`);
        // Both rules' failures are reported, each naming its rule.
        for (const rule of TEARDOWN_RULES) {
          expect(reported).toContain(`rule teardown failed for "${rule}"`);
        }
      });
    });

    describe("timeouts (features/timeouts.feature)", () => {
      it("passes a step that finishes inside its own timeout", () => {
        expect(scenario(run, "A step that finishes inside its own timeout passes").status).toBe(
          "passed"
        );
      });

      it("fails a step that overruns its own timeout, naming the step", () => {
        const title = "A step that overruns its own timeout fails and is named";
        expect(scenario(run, title).status).toBe("failed");
        expect(failureOf(run, title)).toContain(
          'Step "When the inventory service answers after 800ms" timed out after 200ms'
        );
        expect(journalFor(run, title)).not.toContain("step: this step is never reached");
      });

      it("lets a step without a timeout of its own run past another step's timeout", () => {
        const title = "A step without a timeout of its own may take longer";
        expect(scenario(run, title).status).toBe("passed");
        expect(journalFor(run, title)).toContain("step: the scenario carries on");
      });

      it("bounds a step without a timeout of its own by the scenario timeout", () => {
        const message = runnerTimeoutOf(run, "The scenario timeout bounds a step without a timeout of its own");
        expect(message).toMatch(RUNNER_TIMEOUT_MESSAGE[runner]);
        expect(message).not.toContain("ExecutionTimeoutError");
      });

      it("does not let a step timeout extend the scenario timeout", () => {
        const message = runnerTimeoutOf(
          run,
          "A step timeout longer than the scenario timeout does not extend it"
        );
        expect(message).toMatch(RUNNER_TIMEOUT_MESSAGE[runner]);
        expect(message).not.toContain("timed out after 5000ms");
      });

      // The failure names the hook kind and name, and the file it was written in (relative to the project, with forward
      // slashes) with the line it was written on. Both runners transform the step files, so the line is mapped back through
      // the runner's source map: it is the line in the file as written, not in the transformed code.
      const hookTimeout = (kind: string, name: string, line: number): RegExp =>
        new RegExp(`${kind} hook "${name}" \\(src/timeouts\\.steps\\.ts:${line}\\) timed out after 100ms`);

      it("fails a Before hook that overruns its own timeout, naming the hook and its source", () => {
        const title = "A hook that overruns its own timeout fails and is named";
        const message = failureOf(run, title).replace(/\\/g, "/");
        expect(message).toMatch(hookTimeout("Before", "warm cache", 34));
        // The scenario stopped at the hook, so no step ran. Its After hook still ran, and was told that the scenario failed
        // with the timeout error.
        const [first, outcome, ...rest] = journalFor(run, title).map((name) => name.replace(/\\/g, "/"));
        expect(first).toBe("always");
        expect(outcome?.startsWith("outcome: failed (")).toBe(true);
        expect(outcome).toMatch(hookTimeout("Before", "warm cache", 34));
        expect(rest).toEqual([]);
      });

      it("keeps running After hooks when one times out, and fails the scenario naming it", () => {
        const title = "A timed-out After hook does not stop the hooks after it";
        expect(scenario(run, title).status).toBe("failed");
        const message = failureOf(run, title).replace(/\\/g, "/");
        expect(message).toMatch(hookTimeout("After", "flush metrics", 44));
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: the scenario carries on",
          "flush metrics",
          "close session",
        ]);
      });
    });

    describe("soft assertions and matcher values (features/soft-assertions.feature)", () => {
      it.each([
        "Soft checks that all pass leave the step green",
        "A soft check of a throwing function",
        "Matcher values stand in for the parts of the order that vary",
      ])("passes: %s", (title) => {
        expect(scenario(run, title).status).toBe("passed");
      });

      it("runs every soft check, fails the step at its end and lists each failure in order", () => {
        const title = "A step with failing soft checks runs to its end and lists every failure";
        const message = failureOf(run, title);
        expect(message).toContain("2 assertions failed");
        expect(message.indexOf("1) toBe [totals.issues]")).toBeGreaterThan(-1);
        expect(message.indexOf("2) toBe [totals.chunks]")).toBeGreaterThan(
          message.indexOf("1) toBe [totals.issues]")
        );
        expect(message).toContain("Expected: 9");
        expect(message).toContain("Expected: 8");
        // the soft check that passed is not listed
        expect(message).not.toContain("totals.cities");
        // the handler ran to its end, and the failure then stopped the scenario
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: soft checks reached the end",
        ]);
      });

      it("lists a hard failure after the soft ones, and stops the step there", () => {
        const title = "A hard assertion in the same step is listed after the soft failures";
        const message = failureOf(run, title);
        expect(message).toContain("2 assertions failed");
        expect(message.indexOf("Expected: 0")).toBeGreaterThan(-1);
        expect(message.indexOf("Expected: 7")).toBeGreaterThan(message.indexOf("Expected: 0"));
        expect(journalFor(run, title)).toEqual(["always"]);
      });

      it("lists a precondition error that is not an assertion last", () => {
        const title = "A precondition error in the step is listed after the soft failures";
        const message = failureOf(run, title);
        expect(message).toContain("2 assertions failed");
        expect(message).toContain("1) toBe [totals.issues]");
        expect(message).toContain("2) unexpected error");
        expect(message).toContain("precondition: the order service answered 503");
      });

      it("collects the hard assertions inside ensure.all and reports them once", () => {
        const title = "A block of hard assertions inside ensure.all is collected and reported once";
        const message = failureOf(run, title);
        expect(message).toContain("2 assertions failed");
        expect(message).toContain("1) toBe [totals.issues]");
        expect(message).toContain("2) toBe [totals.chunks]");
        expect(message).not.toContain("totals.cities");
        expect(journalFor(run, title)).toEqual(["always"]);
      });

      it("prints a failed matcher value the way Jest does, with only the real differences in the diff", () => {
        const message = failureOf(run, "A failed matcher value prints readably in the step failure");
        expect(message).toContain("StringMatching /^inv_/");
        expect(message).toContain("NumberCloseTo 4.5 (2 digits)");
        expect(message).toMatch(/^- +"ticket": StringMatching \/\^inv_\/,$/m);
        expect(message).toMatch(/^\+ +"ticket": "ord_1042",$/m);
        // the price matched its matcher value, so it is not a difference
        expect(message).not.toMatch(/^[-+] +"price"/m);
      });
    });

    describe("async assertions (features/async-assertions.feature)", () => {
      it.each([
        "A repair job that completes after a few checks passes eventually",
        "A status check that fails now and then does not fail the step",
        "What a promise resolves to is checked with the usual matchers",
        "A rejection that the step handles is not a forgotten await",
      ])("passes: %s", (title) => {
        expect(scenario(run, title).status).toBe("passed");
      });

      it("keeps the error of a failed check that the step handled, and the step goes on", () => {
        expect(
          journalFor(run, "A rejection that the step handles is not a forgotten await")
        ).toEqual(["always", "step: handled EnsureError"]);
      });

      it("fails a job that never completes with its last status, the attempt count and the time", () => {
        const title =
          "A repair job that never completes fails with its last status and the attempt count";
        const message = failureOf(run, title);
        expect(message).toMatch(
          /ensure\.eventually: toMatchObject did not pass after \d+ attempts over \d+ms \(the 250ms timeout was reached\)/
        );
        const attempts = Number(/after (\d+) attempts/.exec(message)?.[1]);
        expect(attempts).toBeGreaterThan(2);
        expect(message).toContain("Last value: {");
        expect(message).toContain("status: 'running'");
        expect(message).toContain("ensure.eventually: toMatchObject did not pass");
        expect(journalFor(run, title)).toEqual(["always"]);
      });

      it("reports the last error when the status check keeps throwing", () => {
        const message = failureOf(run, "A status check that keeps failing is reported with its last error");
        expect(message).toMatch(
          /did not pass after \d+ attempts over \d+ms \(the 250ms timeout was reached\)/
        );
        expect(message).toMatch(/Last attempt threw: Error: repair service answered 503 \(check \d+\)/);
      });

      it("collects a soft eventually failure with the other soft checks, and runs on", () => {
        const title = "A soft eventually failure is collected with the other soft checks";
        const message = failureOf(run, title);
        expect(message).toContain("2 assertions failed");
        expect(message).toContain("1) toMatchObject [repair job]");
        expect(message).toContain("did not pass after");
        expect(message).toContain("2) toBe [totals.chunks]");
        expect(message).toContain("Expected: 5");
        // the handler ran to its end, and the collected failures then stopped the scenario
        expect(journalFor(run, title)).toEqual(["always", "step: soft checks reached the end"]);
      });

      it("fails resolves for a promise that rejected, and names the rejection", () => {
        const message = failureOf(run, "A promise that rejects fails resolves and names the rejection");
        expect(message).toContain("Expected promise to resolve, but it rejected");
        expect(message).toContain("no status for");
        expect(message).toContain("ensure(received).resolves.toEqual(expected)");
      });

      it("fails the step for a forgotten await, naming the matcher, its code and the line", () => {
        const title = "A forgotten await fails the step, naming the matcher and the line";
        const message = failureOf(run, title);
        expect(message).toMatch(
          /AM5001: un-awaited assertion 'eventually\.toMatchObject' at \S*async-assertions\.steps\.ts:136\b/
        );
        expect(message).toContain("add `await` before it");
        // the step ran to its end without waiting; the check was stopped with it
        expect(journalFor(run, title)).toEqual([
          "always",
          "step: reached the end without waiting",
        ]);
      });

      it("stops an eventually that was still polling when its step timed out", () => {
        const title = "A step that times out stops the eventually that was still polling";
        expect(failureOf(run, title)).toMatch(/timed out after 150ms/);
        expect(journalFor(run, title)).toContain("poll stopped: true");
      });

      it("catches a forgotten resolves, and says the check would have failed", () => {
        const title = "A forgotten resolves is caught even when the check would have failed";
        const message = failureOf(run, title);
        expect(message).toMatch(
          /AM5001: un-awaited assertion 'resolves\.toMatchObject' at \S*async-assertions\.steps\.ts:144\b/
        );
        expect(message).toContain("it had already failed: ");
      });
    });
  });
}
