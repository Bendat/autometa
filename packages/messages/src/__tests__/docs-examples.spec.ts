import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseNdjson } from "../index.js";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The reader on the Cucumber Messages reference page ("List the failed scenarios"), kept here so
 * the page's example runs against real output.
 */
function failedScenarios(text: string): string[] {
  const envelopes = parseNdjson(text);
  const pickles = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle] as const] : [])));
  const testCases = new Map(envelopes.flatMap((e) => (e.testCase ? [[e.testCase.id, e.testCase] as const] : [])));
  const attempts = new Map(
    envelopes.flatMap((e) => (e.testCaseStarted ? [[e.testCaseStarted.id, e.testCaseStarted] as const] : []))
  );

  const lines: string[] = [];
  for (const { testStepFinished } of envelopes) {
    if (testStepFinished?.testStepResult.status !== "FAILED") continue;
    const attempt = attempts.get(testStepFinished.testCaseStartedId);
    const testCase = attempt && testCases.get(attempt.testCaseId);
    const pickle = testCase && pickles.get(testCase.pickleId);
    if (!attempt || !pickle) continue;
    lines.push(`${pickle.uri}: ${pickle.name} (attempt ${attempt.attempt + 1})`);
    lines.push(`  ${testStepFinished.testStepResult.exception?.message}`);
  }
  return lines;
}

describe("the reader on the reference page", () => {
  it("lists the failed scenarios of a stored run", () => {
    const text = readFileSync(join(here, "golden", "failing-scenario.ndjson"), "utf8");
    expect(failedScenarios(text)).toEqual([
      "features/ordering.feature: Order a single espresso (attempt 1)",
      "  The order total is 3.00 EUR, expected 2.50 EUR",
    ]);
  });
});
