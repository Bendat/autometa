/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { materializeProject, type ConformanceProject } from "@autometa/project/testing";
import { describe, expect, it } from "vitest";

/**
 * `autometa run --standalone` on a project with a quarantine file, as a user runs it: what the run prints, the exit code, and
 * the Messages stream. The built CLI is the one under test (`pnpm --filter @autometa/cli build`). The scratch folders sit under
 * `packages/cli/.conformance`, below this package's `node_modules`, which holds the packages the files in them import.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
const workDir = join(packageDir, ".conformance", "quarantine");

const entry = (scenario: string, reason: string) => ({ feature: "features/till.feature", scenario, reason, owner: "till-team", since: "2026-01-02", issue: "TILL-9" });

const project = (name: string, scenarios: readonly { readonly title: string; readonly step: string }[], entries: readonly object[]): ConformanceProject => ({
  name: `quarantine/${name}`,
  group: "behaviour",
  summary: "a quarantine file on the standalone run",
  files: {
    "autometa.config.ts": `import { defineConfig } from "@autometa/config";\n\nexport default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["suite.ts"] } } });\n`,
    "autometa.quarantine.json": `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;

Given("the till drops the sale", () => {
  throw new Error("the till dropped the sale");
});
Given("the till answers", () => undefined);
`,
    "features/till.feature": `Feature: Till\n\n${scenarios.map(({ title, step }) => `  Scenario: ${title}\n    Given ${step}\n`).join("\n")}`,
  },
  expect: { model: { features: {} }, scenarios: [], trace: [] },
});

const held = { title: "the till drops a sale", step: "the till drops the sale" };
const fixed = { title: "the till answers again", step: "the till answers" };
const heldEntry = entry(held.title, "The till drops the second sale");
const fixedEntry = entry(fixed.title, "The till used to answer late");

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

interface Run {
  readonly code: number;
  readonly output: string;
  readonly messages: readonly Record<string, unknown>[];
}

const run = (fixture: ConformanceProject, args: readonly string[] = [], env: NodeJS.ProcessEnv = {}): Promise<Run> =>
  new Promise((resolve, reject) => {
    const dir = join(workDir, fixture.name.replace(/\//gu, "__"), args.join("_").replace(/\W+/gu, "-"));
    rmSync(dir, { recursive: true, force: true });
    materializeProject(fixture, dir, { "package.json": `{ "name": "kit-project", "private": true, "type": "module" }\n` });
    mkdirSync(dir, { recursive: true });
    const messagesFile = join(dir, "run.ndjson");
    writeFileSync(messagesFile, "");
    const child = spawn(process.execPath, [cliBin, "run", "--standalone", "-f", `messages:${messagesFile}`, ...args], {
      cwd: dir,
      env: { ...cleanEnv(), AUTOMETA_CACHE_DIR: join(dir, ".autometa/cache"), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({
        code: code ?? 1,
        output: stripVTControlCharacters(output),
        messages: readFileSync(messagesFile, "utf8")
          .split("\n")
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line) as Record<string, unknown>),
      })
    );
  });

const success = (messages: Run["messages"]): unknown =>
  (messages.find((message) => "testRunFinished" in message)?.["testRunFinished"] as { success: boolean }).success;

const stepStatuses = (messages: Run["messages"]): string[] =>
  messages.flatMap((message) =>
    "testStepFinished" in message
      ? [(message["testStepFinished"] as { testStepResult: { status: string } }).testStepResult.status]
      : []
  );

const quarantineRecords = (messages: Run["messages"]): unknown[] =>
  messages.flatMap((message) => {
    const attachment = message["attachment"] as { mediaType: string; body: string } | undefined;
    return attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json"
      ? [(JSON.parse(attachment.body) as { quarantine?: unknown }).quarantine]
      : [];
  });

describe("autometa run on a project with a quarantine file", () => {
  it("does not fail the run for a scenario the file holds: it has its own count, exit code 0", async () => {
    const result = await run(project("held", [held], [heldEntry]));

    expect(result.code).toBe(0);
    expect(result.output).toContain("◇ Scenario: the till drops a sale (quarantined: The till drops the second sale, till-team, since 2026-01-02)");
    expect(result.output).toContain("Held: 1");
    expect(result.output).not.toContain("Failed:");
    // Held is not silent: the failing step and its error are under the mark, as for a failure.
    expect(result.output).toContain("✗ Given the till drops the sale");
    expect(result.output).toContain("Error: the till dropped the sale");
    expect(result.output).toContain("quarantined: 1 held, 0 passing");
    // The step stays FAILED in the stream, and the record says why the run still succeeded.
    expect(stepStatuses(result.messages)).toContain("FAILED");
    expect(success(result.messages)).toBe(true);
    expect(quarantineRecords(result.messages)).toEqual([
      { state: "held", reason: "The till drops the second sale", owner: "till-team", since: "2026-01-02", issue: "TILL-9" },
    ]);
  }, 60_000);

  it("warns with AM7005 for one that passes, and exits 0", async () => {
    const result = await run(project("passing", [fixed], [fixedEntry]));

    expect(result.code).toBe(0);
    expect(result.output).toContain("AM7005: its quarantine entry holds nothing: remove it");
    expect(result.output).toContain("quarantined: 0 held, 1 passing: remove the entries of the passing ones from autometa.quarantine.json (AM7005)");
    expect(success(result.messages)).toBe(true);
  }, 60_000);

  it("fails the one that passes under --strict, with AM7005, and exits 1", async () => {
    const result = await run(project("strict", [held, fixed], [heldEntry, fixedEntry]), ["--strict"]);

    expect(result.code).toBe(1);
    expect(result.output).toContain("AM7005");
    expect(result.output).toContain("Failed: 1");
    expect(result.output).toContain("Held: 1");
    expect(success(result.messages)).toBe(false);
  }, 60_000);

  it("does the same for AUTOMETA_STRICT, which is what a host started directly reads", async () => {
    const result = await run(project("strict-env", [fixed], [fixedEntry]), [], { AUTOMETA_STRICT: "1" });

    expect(result.code).toBe(1);
    expect(result.output).toContain("AM7005");
  }, 60_000);

  it("exits 0 under --strict when every entry still holds something", async () => {
    const result = await run(project("strict-held", [held], [heldEntry]), ["--strict"]);

    expect(result.code).toBe(0);
    expect(result.output).toContain("Held: 1");
  }, 60_000);

  it("still fails the run for a scenario no entry names", async () => {
    const result = await run(project("unnamed", [held, fixed], [fixedEntry]));

    expect(result.code).toBe(1);
    expect(result.output).toContain("Failed: 1");
  }, 60_000);
});
