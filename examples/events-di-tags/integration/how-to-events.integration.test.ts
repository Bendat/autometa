import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { runReportingProject } from "./run-reporting-project";

const expected = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "reporting", "results.expected.txt");

// The how-to "Listen to events" shows this listener and this file.
describe("the results listener", () => {
  it("writes a line for each scenario of the feature, and one for each failed step", async () => {
    const folder = mkdtempSync(path.join(tmpdir(), "autometa-results-"));
    const results = path.join(folder, "results.txt");
    try {
      await runReportingProject({ features: ["features/failures.feature"], env: { RESULTS_FILE: results } });
      expect(readFileSync(results, "utf8")).toBe(readFileSync(expected, "utf8").replace(/\r\n/gu, "\n"));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
