/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { createTerminalReport } from "@autometa/messages/terminal";
import { materializeProject, type ConformanceProject } from "@autometa/project/testing";
import { describe, expect, it } from "vitest";

/**
 * Steps, hooks and attachments under Playwright (D-135). A cafe-shaped project is driven through a real Playwright process
 * (the loader under test is the built one in `dist`: run `pnpm --filter @autometa/playwright-loader build` after changing
 * it), and a small reporter of its own writes out what Playwright's reporter API gives a reporter: the step tree with each
 * step's category, location, skip mark and error, and the attachments. The JSON reporter leaves all of that out.
 *
 * Each expectation is a statement about what Playwright's report shows of a Gherkin scenario:
 *
 * - a step is a `test.step` at its line in the feature, a skipped step is shown skipped;
 * - a hook is a `test.step` at its source;
 * - a user attachment is filed under the step that made it, and a step's log is one `log` attachment;
 * - the scenario's view travels as `_autometa-scenario`, and equals what the standalone runtime prints for the scenario.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const registerUrl = pathToFileURL(join(packageDir, "dist", "register.js")).href;
const workDir = join(packageDir, ".conformance", "steps");
const playwrightBin = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");
const cliBin = join(packageDir, "..", "cli", "dist", "bin.cjs");

const FEATURE = "features/orders.feature";
const PENDING_FEATURE = "features/pending.feature";

const PACKAGE_JSON = `{ "name": "kit-project", "private": true, "type": "module" }\n`;

/** The cafe's failing scenario of D-133, with a Before hook, an attachment and a step that logs twice. */
const project: ConformanceProject = {
  name: "behaviour/host-steps",
  group: "behaviour",
  summary: "a scenario with a Before hook, an attachment, two log entries and a failing third step.",
  files: {
    "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "playwright",
    roots: { features: ["features"], steps: ["suite.ts"] },
  },
});
`,
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then, Before } = root;

Before({ name: "open the till" }, () => undefined);
Given("the customer is {word}", (name: string, { attach }) => {
  attach("customer", name);
});
When("the customer orders {int} {word}", (count: number, drink: string, { log }) => {
  log("placing " + count + " " + drink);
  log.warn("the till is slow");
});
Then("the order was accepted", ({ ensure }) => {
  ensure(201).toBe(200);
});
Then("the order total is {int}", () => undefined);
Then("the bill is {int}", () => undefined);
Then("the customer is still {word}", () => undefined);
Given("the till is not built yet", ({ skip }) => {
  skip("not built yet");
});
`,
    [FEATURE]: `Feature: Orders share what a scenario created

  Scenario: Steps share the order an earlier step placed
    Given the customer is Maya
    When the customer orders 2 latte
    Then the order was accepted
    And the order total is 8
    And the bill is 8
    And the customer is still Maya
`,
    [PENDING_FEATURE]: `Feature: A till that is not built

  Scenario: The till is not built yet
    Given the till is not built yet
    Then the order total is 8
`,
  },
  expect: { model: { features: {} }, scenarios: [] },
};

/** Writes what a reporter can see of each test: the step tree and the attachments. */
const REPORTER = `import { writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.env.STEPS_ROOT ?? process.cwd();
const rel = (file) => (file === undefined ? undefined : relative(root, file).split("\\\\").join("/"));

const stepOf = (step) => ({
  title: step.title,
  category: step.category,
  ...(step.location ? { location: { file: rel(step.location.file), line: step.location.line, column: step.location.column } } : {}),
  skipped: step.annotations.some((annotation) => annotation.type === "skip"),
  ...(step.error ? { error: step.error.message } : {}),
  attachments: step.attachments.map((attachment) => attachment.name),
  steps: step.steps.map(stepOf),
});

export default class StepsReporter {
  onTestEnd(test, result) {
    writeFileSync(
      join(root, "steps." + test.parent.title.replace(/\\W+/g, "-") + ".json"),
      JSON.stringify({
        title: test.title,
        status: result.status,
        steps: result.steps.map(stepOf),
        attachments: result.attachments.map((attachment) => ({
          name: attachment.name,
          contentType: attachment.contentType,
          body: attachment.body === undefined ? undefined : attachment.body.toString("utf8"),
        })),
      })
    );
  }
}
`;

const configFor = (spec: string): string => `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./specs",
  testMatch: ${JSON.stringify(spec.replace(/^specs\//u, ""))},
  workers: 1,
  retries: 0,
  reporter: [["json"], ["./steps-reporter.mjs"]],
});
`;

const run = (command: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, command, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    // A nested run must not inherit this run's Vitest identity or any Autometa selection.
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS|FORCE_COLOR|NO_COLOR)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

interface ReportedStep {
  readonly title: string;
  readonly category: string;
  readonly location?: { readonly file: string; readonly line: number; readonly column: number };
  readonly skipped: boolean;
  readonly error?: string;
  readonly attachments: readonly string[];
  readonly steps: readonly ReportedStep[];
}

interface Reported {
  readonly title: string;
  readonly status: string;
  readonly steps: readonly ReportedStep[];
  readonly attachments: readonly { readonly name: string; readonly contentType: string; readonly body?: string }[];
}

/** The steps of the Gherkin: those whose place is a feature file. Playwright's own `Before Hooks` and the hooks are not. */
const gherkinSteps = (reported: Reported): ReportedStep[] =>
  reported.steps.filter((step) => step.category === "test.step" && step.location?.file.endsWith(".feature") === true);

/** The page whose block is this output (see "the page shows what the run shows"). */
const runnersPage = readFileSync(join(packageDir, "..", "..", "documentation", "website", "docs", "how-to", "running", "runners.md"), "utf8").replace(
  /\r\n/gu,
  "\n"
);

/**
 * The steps a project's own files made, as the page shows them: title, place, and how each ended. Playwright's own rows
 * (`Before Hooks`, fixtures) and rows whose place is in a package are left out.
 */
const stepList = (reported: Reported): string => {
  const own = reported.steps.filter((step) => step.category === "test.step" && step.location !== undefined && !step.location.file.startsWith(".."));
  const width = Math.max(...own.map((step) => step.title.length));
  const where = (step: ReportedStep): string => `${step.location?.file}:${step.location?.line}:${step.location?.column}`;
  const ended = (step: ReportedStep): string => (step.error !== undefined ? "failed" : step.skipped ? "skipped" : "passed");
  return `${own.map((step) => `${step.title.padEnd(width)}  ${where(step)}  ${ended(step)}`).join("\n")}\n`;
};

const drive = async (
  feature: string,
  options: { readonly fromSubfolder?: boolean } = {}
): Promise<{ reported: Reported; output: string; dir: string }> => {
  const dir = join(workDir, `${feature.replace(/\W+/gu, "-")}${options.fromSubfolder ? "-from-subfolder" : ""}`);
  rmSync(dir, { recursive: true, force: true });
  const spec = `specs/${feature.replace(/\//gu, "__")}.entry.mjs`;
  materializeProject(project, dir, {
    "package.json": PACKAGE_JSON,
    "steps-reporter.mjs": REPORTER,
    "playwright.config.mjs": configFor(spec),
    [spec]: `import ${JSON.stringify(`../${feature}`)};\n`,
  });
  mkdirSync(dir, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(),
    AUTOMETA_CACHE_DIR: join(dir, ".cache"),
    NODE_OPTIONS: `--import ${registerUrl}`,
    PWTEST_CACHE_DIR: join(dir, ".pw-cache"),
    STEPS_ROOT: dir,
  };
  // Playwright can be started in a subfolder of the folder that holds its config; the project's root is still the config's.
  const cwd = options.fromSubfolder ? join(dir, "sub") : dir;
  mkdirSync(cwd, { recursive: true });
  const outcome = await run(
    [playwrightBin, "test", "--config", join(dir, "playwright.config.mjs"), "--output", join(dir, ".results")],
    cwd,
    env
  );
  const file = join(dir, `steps.${project.files[feature]?.match(/^Feature: (.*)$/mu)?.[1]?.replace(/\W+/gu, "-") ?? "x"}.json`);
  expect(existsSync(file), `the reporter wrote ${file}\n${outcome.output}`).toBe(true);
  return { reported: JSON.parse(readFileSync(file, "utf8")) as Reported, output: outcome.output, dir };
};

describe("playwright steps (D-135)", () => {
  it(
    "shows a Gherkin scenario as test steps at their lines in the feature",
    async () => {
      const { reported, output } = await drive(FEATURE);
      expect(reported.status, output).toBe("failed");

      const steps = gherkinSteps(reported);
      expect(steps.map((step) => [step.title, step.location?.file, step.location?.line, step.skipped])).toEqual([
        ["Given the customer is Maya", FEATURE, 4, false],
        ["When the customer orders 2 latte", FEATURE, 5, false],
        ["Then the order was accepted", FEATURE, 6, false],
        ["And the order total is 8", FEATURE, 7, true],
        ["And the bill is 8", FEATURE, 8, true],
        ["And the customer is still Maya", FEATURE, 9, true],
      ]);
      // The step that failed carries the error, and the ones before and after it do not.
      expect(steps.map((step) => step.error !== undefined)).toEqual([false, false, true, false, false, false]);
      expect(stripVTControlCharacters(steps[2]?.error ?? "")).toContain("Expected: 200");
      // Not boxed: the step's error is the assertion's own, with its own stack, not a message about the step.
      expect(steps[0]?.location?.column).toBe(5);
    },
    180_000
  );

  it(
    "shows on the page what the run shows",
    async () => {
      const { reported } = await drive(FEATURE);
      const list = stepList(reported);
      expect(runnersPage, `The Playwright section of runners.md has no block with this output:\n${list}`).toContain(`\`\`\`text\n${list}\`\`\``);
    },
    180_000
  );

  it(
    "places the steps at the real feature file when Playwright is started in a subfolder of the project",
    async () => {
      const { reported, dir, output } = await drive(FEATURE, { fromSubfolder: true });
      expect(reported.status, output).toBe("failed");
      // The feature's uri is relative to the project's root (where the config is), not to the folder the run started in.
      expect(gherkinSteps(reported).map((step) => [step.location?.file, step.location?.line])).toEqual([
        [FEATURE, 4],
        [FEATURE, 5],
        [FEATURE, 6],
        [FEATURE, 7],
        [FEATURE, 8],
        [FEATURE, 9],
      ]);
      expect(existsSync(join(dir, FEATURE))).toBe(true);
    },
    180_000
  );

  it(
    "shows a hook as a test step at its source",
    async () => {
      const { reported } = await drive(FEATURE);
      const hooks = reported.steps.filter((step) => step.category === "test.step" && step.location?.file === "suite.ts");
      expect(hooks.map((step) => [step.title, step.location?.line])).toEqual([["Before: open the till", 6]]);
    },
    180_000
  );

  it(
    "files an attachment under its step and a step's log entries as one `log` attachment",
    async () => {
      const { reported } = await drive(FEATURE);
      const [given, when] = gherkinSteps(reported);
      const filedUnder = (step: ReportedStep | undefined): string[] =>
        (step?.steps ?? []).filter((child) => child.category === "test.attach").flatMap((child) => child.attachments);
      expect(filedUnder(given)).toEqual(["customer"]);
      expect(filedUnder(when)).toEqual(["log"]);
      const log = reported.attachments.filter((attachment) => attachment.name === "log");
      expect(log).toHaveLength(1);
      expect(log[0]?.body).toBe("placing 2 latte\nwarn  the till is slow");
      expect(reported.attachments.find((attachment) => attachment.name === "customer")?.body).toBe("Maya");
    },
    180_000
  );

  it(
    "carries the scenario's view in an attachment Playwright's own reports leave out, equal to the standalone runtime's",
    async () => {
      const { reported } = await drive(FEATURE);
      const attachment = reported.attachments.find((candidate) => candidate.name === "_autometa-scenario");
      expect(attachment?.contentType).toBe("application/vnd.autometa.scenario-view+json");
      const view = JSON.parse(attachment?.body ?? "{}") as {
        version: number;
        name: string;
        attempts: Array<{ status: string; items: Array<{ kind: string; text: string; status: string; location?: { file: string; line: number }; logs: Array<{ level: string; text: string }>; error?: { message: string } }> }>;
      };
      expect(view.version).toBe(1);
      expect(view.name).toBe("Steps share the order an earlier step placed");
      const items = view.attempts[0]?.items ?? [];
      expect(items.map((item) => [item.kind, item.text, item.status])).toEqual([
        ["hook", "Before: open the till", "passed"],
        ["step", "the customer is Maya", "passed"],
        ["step", "the customer orders 2 latte", "passed"],
        ["step", "the order was accepted", "failed"],
        ["step", "the order total is 8", "skipped"],
        ["step", "the bill is 8", "skipped"],
        ["step", "the customer is still Maya", "skipped"],
        ["hook", "After", "passed"],
      ]);
      // What Playwright's step tree cannot carry: levels.
      expect(items[2]?.logs.map((entry) => [entry.level, entry.text])).toEqual([
        ["info", "placing 2 latte"],
        ["warn", "the till is slow"],
      ]);
      expect(stripVTControlCharacters(items[3]?.error?.message ?? "")).toContain("Expected: 200");
    },
    180_000
  );

  it(
    "prints the view as the standalone runtime prints the scenario",
    async () => {
      const { reported, dir } = await drive(FEATURE);
      const attachment = reported.attachments.find((candidate) => candidate.name === "_autometa-scenario");
      const lines: string[] = [];
      const report = createTerminalReport({
        write: (line) => lines.push(line),
        color: false,
        readSource: (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : undefined),
      });
      report.scenario(JSON.parse(attachment?.body ?? "{}"));
      report.end();

      const standalone = await run([cliBin, "run", "--standalone"], dir, { ...cleanEnv(), NO_COLOR: "1", AUTOMETA_CACHE_DIR: join(dir, ".cache-standalone") });
      const block = stripVTControlCharacters(standalone.output).split("\n");
      const start = block.findIndex((line) => line.startsWith("Feature: Orders"));
      const end = block.findIndex((line, at) => at > start && line.startsWith("Feature: "));
      // What differs by nature: how long the scenario took, and how many frames of the framework are under the failure.
      const same = (text: string): string =>
        stripVTControlCharacters(text)
          .replace(/ \(\d+(?:\.\d+)? ms\)/gu, "")
          .replace(/\d+ frames? inside Autometa hidden/gu, "N frames inside Autometa hidden");
      expect(lines.join("\n").split("\n").map(same)).toEqual(block.slice(start, end).map(same));
    },
    180_000
  );

  it(
    "shows a step that ends the scenario pending as skipped, not failed, and the test as skipped",
    async () => {
      const { reported } = await drive(PENDING_FEATURE);
      expect(reported.status).toBe("skipped");
      const steps = gherkinSteps(reported);
      expect(steps.map((step) => [step.title, step.skipped, step.error === undefined])).toEqual([
        ["Given the till is not built yet", true, true],
        ["Then the order total is 8", true, true],
      ]);
    },
    180_000
  );
});
