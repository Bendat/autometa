import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { fixtureEnvelopes } from "../__tests__/helpers.js";
import { readRun } from "./ingest.js";

describe("the same run, written two ways", () => {
  it("reads the captured cafe run the way its own counts say", () => {
    const run = readRun(fixtureEnvelopes("cafe-run.ndjson"));
    const testCases = fixtureEnvelopes("cafe-run.ndjson").filter(
      (envelope) => envelope.testCaseStarted
    ).length;
    expect(run.scenarios).toHaveLength(testCases);
  });
});

// The Messages writer keeps golden files of every shape it writes. When this package is built inside the
// workspace they are read too, so a shape the writer adds is read here at once.
const golden = join(
  process.cwd(),
  "..",
  "messages",
  "src",
  "__tests__",
  "golden"
);
const names = existsSync(golden)
  ? readdirSync(golden).filter((name) => name.endsWith(".ndjson"))
  : [];

describe.skipIf(names.length === 0)(
  "the Messages writer's golden files",
  () => {
    it.each(names)(
      "%s is read without an error, and every scenario has a status and a feature",
      async (name) => {
        const { readFile } = await import("node:fs/promises");
        const { parseNdjson } = await import("@autometa/messages");
        const run = readRun(
          parseNdjson(await readFile(join(golden, name), "utf8"))
        );
        for (const scenario of run.scenarios) {
          expect(scenario.status).toBeTruthy();
          expect(run.features[scenario.featureIdx]).toBeDefined();
        }
      }
    );
  }
);
