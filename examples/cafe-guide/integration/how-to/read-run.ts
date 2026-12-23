import { readFileSync } from "node:fs";
import type { Envelope, Pickle, TestCase } from "@cucumber/messages";

// Lists the scenarios of a run that did not pass: `node scripts/read-run.ts reports/run.ndjson`.
const file = process.argv[2] ?? "reports/run.ndjson";
const envelopes = readFileSync(file, "utf8")
  .split("\n")
  .filter((line) => line !== "")
  .map((line) => JSON.parse(line) as Envelope);

// Messages point at each other by id: step result, attempt, test case, pickle (the scenario).
const pickles = new Map<string, Pickle>();
const testCases = new Map<string, TestCase>();
const attempts = new Map<string, string>(); // attempt id to test case id
const lastAttempts = new Set<string>();
for (const { pickle, testCase, testCaseStarted, testCaseFinished } of envelopes) {
  if (pickle) pickles.set(pickle.id, pickle);
  if (testCase) testCases.set(testCase.id, testCase);
  if (testCaseStarted) attempts.set(testCaseStarted.id, testCaseStarted.testCaseId);
  // A retried attempt is not the scenario's result.
  if (testCaseFinished && !testCaseFinished.willBeRetried) lastAttempts.add(testCaseFinished.testCaseStartedId);
}

for (const { testStepFinished } of envelopes) {
  if (!testStepFinished || !lastAttempts.has(testStepFinished.testCaseStartedId)) continue;
  const { status } = testStepFinished.testStepResult;
  if (status !== "FAILED" && status !== "PENDING") continue;
  const testCase = testCases.get(attempts.get(testStepFinished.testCaseStartedId) ?? "");
  const pickle = pickles.get(testCase?.pickleId ?? "");
  console.log(`${status} ${pickle?.uri}: ${pickle?.name}`);
}
