import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseNdjson } from "@autometa/messages";
import type { Envelope } from "@cucumber/messages";

import { readRun } from "../model/ingest.js";
import type { Run, Scenario } from "../model/types.js";

export const fixtures = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures"
);

export const fixturePath = (name: string): string => join(fixtures, name);

export const fixtureEnvelopes = (name: string): Envelope[] =>
  parseNdjson(readFileSync(fixturePath(name), "utf8"));

export const fixtureRun = (name: string): Run =>
  readRun(fixtureEnvelopes(name));

/** The scenario with this name, or a failed assertion that names what was looked for. */
export function scenarioNamed(run: Run, name: string): Scenario {
  const found = run.scenarios.find((scenario) => scenario.name === name);
  if (found === undefined) {
    throw new Error(
      `No scenario named "${name}" in the run; it has ${run.scenarios
        .map((s) => s.name)
        .join(", ")}`
    );
  }
  return found;
}
