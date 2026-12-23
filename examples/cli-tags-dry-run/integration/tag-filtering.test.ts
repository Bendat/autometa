/**
 * Playbook: selecting scenarios per run with `autometa run --tags` and the AUTOMETA_TAGS /
 * CUCUMBER_FILTER_TAGS environment variables (standalone runtime).
 *
 * Every test spawns the built CLI against this example project. Which scenarios ran is read
 * from the journal the BeforeScenario hook writes, not from the reporter output.
 *
 * Precedence, highest first: --tags, AUTOMETA_TAGS, CUCUMBER_FILTER_TAGS, test.tagFilter
 * (autometa.config.ts sets "not @wip"). Blank values are ignored.
 */
import { describe, expect, it } from "vitest";

import { autometa, standaloneSummary } from "./support/autometa-cli";
import {
  DEFAULT_SELECTION,
  LOYALTY,
  ORDERS_NOT_SLOW,
  PAYMENTS,
  SEASONAL_OR_CASH,
  SLOW,
  SMOKE,
  SMOKE_OR_LOYALTY_NOT_PAYMENTS,
} from "./support/scenarios";

describe("tag expressions with --tags (standalone)", () => {
  it("without --tags, test.tagFilter from config applies: everything except @wip runs", async () => {
    const run = await autometa(["run", "--standalone"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(DEFAULT_SELECTION);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 8, Passed: 8, "Not selected": 3 });
  });

  it("--tags @smoke matches scenario, Examples and in-Rule tags", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@smoke"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 4, Passed: 4, "Not selected": 7 });
  });

  it("-t is the short form, and feature tags are inherited: -t \"@orders and not @slow\"", async () => {
    const run = await autometa(["run", "--standalone", "-t", "@orders and not @slow"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(ORDERS_NOT_SLOW);
  });

  it("Rule tags are inherited by the Rule's scenarios: --tags @loyalty", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@loyalty"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(LOYALTY);
  });

  it("or combines an Examples tag with a scenario tag: --tags \"@seasonal or @cash\"", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@seasonal or @cash"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SEASONAL_OR_CASH);
  });

  it("accepts expressions that start with a parenthesis (not allowed in test.tagFilter)", async () => {
    const run = await autometa([
      "run",
      "--standalone",
      "--tags",
      "(@smoke or @loyalty) and not @payments",
    ]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE_OR_LOYALTY_NOT_PAYMENTS);
  });

  it("combines with feature file patterns: --tags @smoke features/payments.feature", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "features/payments.feature"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(["Pay by card"]);
  });

  it("overrides the config filter, so excluded @wip scenarios can be selected deliberately", async () => {
    // The @wip scenarios have undefined and ambiguous steps, so a real run of them fails.
    // That failure is the proof that --tags replaced "not @wip" from autometa.config.ts.
    const run = await autometa(["run", "--standalone", "--tags", "@typo"]);

    expect(run.exitCode, run.output).not.toBe(0);
    expect(run.output).toContain("A typo in a step");
    expect(run.output).toContain("No step definition matched");
    // The normal runtime error suggests the closest definition too.
    expect(run.output).toContain("the coffee bar is open");
  });

  it("keeps the config exclusion only when the expression repeats it: \"not @wip and not @slow\"", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "not @wip and not @slow"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(
      DEFAULT_SELECTION.filter(
        (name) => name !== "Order a round for the whole office" && name !== "Pay with exact cash"
      )
    );
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 6, Passed: 6, "Not selected": 5 });
  });

  it("uses the last value when --tags is passed more than once", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--tags", "@slow"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SLOW);
  });

  it("an invalid expression stops the run with AM1206 and exit code 2 before any scenario starts", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@smoke and"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain("AM1206");
    expect(run.scenarios).toEqual([]);
    expect(run.journal).toEqual([]);
  });
});

describe("environment variables and precedence (standalone)", () => {
  it("CUCUMBER_FILTER_TAGS (v0 parity) overrides test.tagFilter", async () => {
    const run = await autometa(["run", "--standalone"], { env: { CUCUMBER_FILTER_TAGS: "@slow" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SLOW);
  });

  it("AUTOMETA_TAGS overrides test.tagFilter", async () => {
    const run = await autometa(["run", "--standalone"], { env: { AUTOMETA_TAGS: "@payments" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(PAYMENTS);
  });

  it("AUTOMETA_TAGS wins over CUCUMBER_FILTER_TAGS", async () => {
    const run = await autometa(["run", "--standalone"], {
      env: { AUTOMETA_TAGS: "@payments", CUCUMBER_FILTER_TAGS: "@slow" },
    });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(PAYMENTS);
  });

  it("--tags wins over both environment variables", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@loyalty"], {
      env: { AUTOMETA_TAGS: "@payments", CUCUMBER_FILTER_TAGS: "@slow" },
    });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(LOYALTY);
  });

  it("a blank AUTOMETA_TAGS is ignored and the next source applies", async () => {
    const run = await autometa(["run", "--standalone"], {
      env: { AUTOMETA_TAGS: "   ", CUCUMBER_FILTER_TAGS: "@slow" },
    });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SLOW);
  });

  it("a blank --tags is ignored and the environment applies", async () => {
    const run = await autometa(["run", "--standalone", "--tags", "  "], {
      env: { AUTOMETA_TAGS: "@payments" },
    });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(PAYMENTS);
  });
});
