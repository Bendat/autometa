/**
 * Playbook: `logging.groupSteps`.
 *
 * Runs the same features twice through the real vitest runner: once with the
 * default config, once with `AUTOMETA_ENV=grouped`, which selects the
 * `grouped` environment in `reporting/autometa.config.ts`
 * (`logging: { groupSteps: true }`). Asserts on the console output vitest
 * prints for each test: structure only, no timings.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { consoleOutputFor, runReportingProject, type ReportingRun } from "./run-reporting-project";

const features = ["features/checkout.feature", "features/failures.feature"];

let grouped: ReportingRun;
let ungrouped: ReportingRun;

beforeAll(async () => {
  [grouped, ungrouped] = await Promise.all([
    runReportingProject({ features, env: { AUTOMETA_ENV: "grouped" } }),
    runReportingProject({ features }),
  ]);
}, 120_000);

describe("logging.groupSteps: true", () => {
  it("prints each step as a group label and indents what the step logged", () => {
    expect(consoleOutputFor(grouped, "Paying for a basket")).toEqual([
      'Given a basket for "Ada"',
      "  opening a basket for Ada",
      'When I add 2 "flat white" at £3.50',
      "  adding 2 x flat white",
      // BeforeStep hook output: hooks run outside the step's group.
      "[hook] warming up the coffee machine",
      "And the barista takes 40 milliseconds to prepare the order",
      "Then the basket total is £7.00",
    ]);
  });

  it("labels Scenario Outline steps with the values from the Examples row", () => {
    expect(consoleOutputFor(grouped, "Applying discount code HALF")).toEqual([
      'Given a basket for "Ada"',
      "  opening a basket for Ada",
      'When I add 2 "espresso" at £2.50',
      "  adding 2 x espresso",
      'And I apply the discount code "HALF"',
      "Then the basket total is £2.50",
    ]);
  });

  it("closes the group when a step fails, so later output is not indented", () => {
    expect(consoleOutputFor(grouped, "A failing step skips the rest of the scenario")).toEqual([
      'Given a basket for "Grace"',
      "  opening a basket for Grace",
      'When I add 1 "latte" at £3.00',
      "  adding 1 x latte",
      "And the payment provider declines the card",
      "  contacting the payment provider",
      // Skipped steps never run, so they print nothing.
    ]);
    // The next scenario in the same file starts back at column 0.
    expect(
      consoleOutputFor(grouped, "A pending step marks the scenario pending and skips the rest")
    ).toEqual([
      'Given a basket for "Linus"',
      "  opening a basket for Linus",
      "When I redeem my loyalty points",
    ]);
  });

  it("does not change the events a reporter receives", () => {
    const shape = (run: ReportingRun) =>
      run.records
        .map((record) => ({
          kind: record.kind,
          scenario: record.scenario,
          index: "index" in record ? record.index : undefined,
          status: "status" in record ? record.status : undefined,
          args: "args" in record ? record.args : undefined,
        }))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(grouped.records.length).toBeGreaterThan(0);
    expect(shape(grouped)).toEqual(shape(ungrouped));
  });
});

describe("logging.groupSteps unset (default)", () => {
  it("prints step output as-is, with no step labels and no indentation", () => {
    expect(consoleOutputFor(ungrouped, "Paying for a basket")).toEqual([
      "opening a basket for Ada",
      "adding 2 x flat white",
      "[hook] warming up the coffee machine",
    ]);
    expect(consoleOutputFor(ungrouped, "A failing step skips the rest of the scenario")).toEqual([
      "opening a basket for Grace",
      "adding 1 x latte",
      "contacting the payment provider",
    ]);
  });

  it("never prints a step label", () => {
    expect(ungrouped.output).not.toContain('Given a basket for "Ada"');
    expect(ungrouped.output).not.toContain("And the barista takes 40 milliseconds");
  });
});
