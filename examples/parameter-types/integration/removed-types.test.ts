/**
 * The removed v0 types match no step, proven with `autometa verify`: the real tool, which binds each step through the same
 * matcher a run uses. No scenario runs and no handler is called.
 *
 * `configs/removed-types` is a project of its own. Its features live in integration/fixtures, outside the example's
 * `features` root, and its steps include v0-style definitions with the removed types in their expressions. Each test
 * spawns the built CLI, as a person would.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { EXAMPLE_ROOT, autometa } from "./support/cli";

const PROJECT = "configs/removed-types";

interface Diagnostic {
  readonly code: string;
  readonly message: string;
  readonly location?: { readonly file: string; readonly line?: number };
}

interface Report {
  readonly schema: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly stages: ReadonlyArray<{
    readonly name: string;
    readonly ok?: boolean;
    readonly skipped?: string;
  }>;
  readonly summary: {
    readonly steps: { readonly resolved: number; readonly undefined: number };
  };
  readonly diagnostics: readonly Diagnostic[];
}

const verifyJson = async (
  cwd?: string
): Promise<{ report: Report; exitCode: number }> => {
  const run = await autometa(
    ["verify", "--json"],
    cwd === undefined ? {} : { cwd }
  );
  return { report: JSON.parse(run.output) as Report, exitCode: run.exitCode };
};

/** 1-based line of the first line in `featurePath` (relative to the example) that contains `text`. */
const lineIn = (featurePath: string, text: string): number => {
  const lines = readFileSync(join(EXAMPLE_ROOT, featurePath), "utf8").split(
    "\n"
  );
  const index = lines.findIndex((line) => line.includes(text));
  if (index < 0) {
    throw new Error(`'${text}' not found in ${featurePath}`);
  }
  return index + 1;
};

/** A diagnostic's file, as `verify` writes it relative to the example, and its line. */
const where = (diagnostic: Diagnostic): string =>
  `${diagnostic.location?.file.replace(/^(\.\.\/)+/u, "")}:${
    diagnostic.location?.line ?? 0
  }`;

describe("removed v0 types, checked with autometa verify", () => {
  it("names every line that only a removed type would have matched, and exits non-zero", async () => {
    const { report, exitCode } = await verifyJson(PROJECT);

    expect(exitCode).toBe(4);
    expect(report.ok).toBe(false);
    expect(
      report.stages.map((stage) => [stage.name, stage.ok ?? stage.skipped])
    ).toEqual([
      ["parse", true],
      ["resolve", false],
      ["bind", "blocked-by:resolve"],
    ]);

    const undefinedSteps = report.diagnostics
      .filter((diagnostic) => diagnostic.code === "AM2101")
      .map(where)
      .sort();
    expect(undefinedSteps).toEqual(
      [
        `integration/fixtures/removed-types.feature:${lineIn(
          "integration/fixtures/removed-types.feature",
          "Given the value is 42"
        )}`,
        `integration/fixtures/removed-types.feature:${lineIn(
          "integration/fixtures/removed-types.feature",
          "And the item is 7"
        )}`,
        `integration/fixtures/removed-types.feature:${lineIn(
          "integration/fixtures/removed-types.feature",
          "And the item count is 3"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "is yes"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "feature flag is 1"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "opt-in is True"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "scheduled for 2024-03-01T06"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "scheduled for 01/03/2024"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "scheduled for tomorrow"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "Given I am first in the queue"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "I am 1 in the queue"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "I am #1 in the queue"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "the banner reads Welcome"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "is set to active"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "is set to 1,000"
        )}`,
        `integration/fixtures/not-matched.feature:${lineIn(
          "integration/fixtures/not-matched.feature",
          "is set to 007"
        )}`,
      ].sort()
    );
  });

  it("resolves the control line, so the undefined report is not an empty check", async () => {
    const { report } = await verifyJson(PROJECT);

    // 17 lines in all: 16 undefined and one control, `Given I am 1st in the queue`, which matches.
    expect(report.summary.steps).toMatchObject({ resolved: 1, undefined: 16 });
    const control = lineIn(
      "integration/fixtures/not-matched.feature",
      "Given I am 1st in the queue"
    );
    expect(report.diagnostics.map(where)).not.toContain(
      `integration/fixtures/not-matched.feature:${control}`
    );
  });

  it("warns that each v0 expression does not compile, so it is compared as plain text", async () => {
    const { report } = await verifyJson(PROJECT);

    const warnings = report.diagnostics
      .filter((diagnostic) => diagnostic.code === "AM2106")
      .map((diagnostic) => diagnostic.message);
    for (const type of ["primitive", "any", "unknown"]) {
      expect(
        warnings.some((message) =>
          message.includes(`Undefined parameter type '${type}'`)
        ),
        type
      ).toBe(true);
    }
  });

  it("the example's own project verifies clean: no removed type, no undefined step", async () => {
    const { report, exitCode } = await verifyJson();

    expect(exitCode, JSON.stringify(report.diagnostics)).toBe(0);
    expect(report.ok).toBe(true);
    expect(report.summary.steps.undefined).toBe(0);
  });
});
