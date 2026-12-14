/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { materializeProject, type ConformanceProject } from "@autometa/project/testing";
import { describe, expect, it } from "vitest";

/**
 * Autometa's reporter for Playwright (D-136), in a real Playwright process. A cafe-shaped project is driven with the
 * reporter alone and beside `html`, and what it prints is held against what `autometa run --standalone` prints for the
 * same project. The loader under test is the built one in `dist`: run `pnpm --filter @autometa/playwright-loader build`
 * after changing it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const registerUrl = pathToFileURL(join(packageDir, "dist", "register.js")).href;
const reporterFile = join(packageDir, "dist", "reporter", "index.js");
const workDir = join(packageDir, ".conformance", "reporter");
const playwrightBin = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");
const cliBin = join(packageDir, "..", "cli", "dist", "bin.cjs");

const FEATURE = "features/orders.feature";

/** The page whose block is this output (see "shows on the page what the run shows"). */
const runnersPage = readFileSync(
  join(packageDir, "..", "..", "documentation", "website", "docs", "how-to", "running", "runners.md"),
  "utf8"
).replace(/\r\n/gu, "\n");
const PACKAGE_JSON = `{ "name": "kit-project", "private": true, "type": "module" }\n`;

/** The cafe's failing scenario of D-133: the third of six steps fails, after it wrote a line to the console. */
const project: ConformanceProject = {
  name: "behaviour/playwright-reporter",
  group: "behaviour",
  summary: "a scenario with a Before hook and a failing third step that writes to the console.",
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
Given("the customer is {word}", () => undefined);
When("the customer orders {int} {word}", () => undefined);
Then("the order was accepted", ({ ensure }) => {
  console.log("placed order", 201);
  ensure(201).toBe(200);
});
Then("the relay is called", () => {
  console.log("calling the relay with", process.env.RELAY_TOKEN);
  console.error(\`relay answered for \${process.env.RELAY_TOKEN}\`);
});
Then("the order total is {int}", () => undefined);
Then("the bill is {int}", () => undefined);
Then("the customer is still {word}", () => undefined);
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
  },
  expect: { model: { features: {} }, scenarios: [] },
};

/** A plain Playwright test, in the same run as the feature. */
const PLAIN_SPEC = `import { expect, test } from "@playwright/test";

test.describe("Till", () => {
  test("adds up", async () => {
    await test.step("add two and two", async () => {
      expect(2 + 2).toBe(4);
    });
  });
});
`;

const configFor = (reporters: string, extra = ""): string => `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./specs",
  testMatch: ["orders.entry.mjs", "plain.spec.ts", "relay.entry.mjs"],
  workers: 1,
  retries: 0,
  reporter: ${reporters},
${extra}});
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
    // A nested run must not inherit this run's Vitest identity, any Autometa selection or its colour settings.
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS|FORCE_COLOR|NO_COLOR)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

interface Drive {
  readonly name: string;
  /** Extra files, and extra environment for the Playwright process. */
  readonly files?: Readonly<Record<string, string>>;
  readonly env?: NodeJS.ProcessEnv;
  readonly reporters: string;
  readonly extraConfig?: string;
  readonly withPlain?: boolean;
}

const drive = async (options: Drive): Promise<{ output: string; raw: string; dir: string; code: number }> => {
  const dir = join(workDir, options.name);
  rmSync(dir, { recursive: true, force: true });
  materializeProject(project, dir, {
    "package.json": PACKAGE_JSON,
    "playwright.config.mjs": configFor(options.reporters, options.extraConfig),
    "specs/orders.entry.mjs": `import ${JSON.stringify(`../${FEATURE}`)};\n`,
    ...(options.withPlain ? { "specs/plain.spec.ts": PLAIN_SPEC } : {}),
    ...options.files,
  });
  mkdirSync(dir, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(),
    AUTOMETA_CACHE_DIR: join(dir, ".cache"),
    NODE_OPTIONS: `--import ${registerUrl}`,
    PWTEST_CACHE_DIR: join(dir, ".pw-cache"),
    ...options.env,
  };
  const outcome = await run(
    [playwrightBin, "test", "--config", join(dir, "playwright.config.mjs"), "--output", join(dir, ".results")],
    dir,
    env
  );
  return { output: stripVTControlCharacters(outcome.output), raw: outcome.output, dir, code: outcome.code };
};

/** What differs by nature between two runs of the same scenario: how long it took, and how many frames of the framework there are. */
const same = (text: string): string =>
  text
    .replace(/ \(\d+(?:\.\d+)? ms\)/gu, "")
    .replace(/\d+ frames? inside Autometa hidden/gu, "N frames inside Autometa hidden")
    .replace(/^(Total: .*\| Duration: ).*$/gmu, "$1D");

/** The lines of the first feature's block: from its heading to the line before the summary. */
const blockOf = (output: string): string[] => {
  const lines = output.split("\n");
  const start = lines.findIndex((line) => line.startsWith("Feature: Orders"));
  const end = lines.findIndex((line, at) => at > start && /^(?:Environment: |Total: )/u.test(line));
  return lines.slice(start, end < 0 ? undefined : end);
};

interface JsonResult {
  readonly stdout?: ReadonlyArray<{ text?: string }>;
  readonly stderr?: ReadonlyArray<{ text?: string }>;
  readonly errors?: ReadonlyArray<{ message?: string }>;
}
interface JsonSuite {
  readonly suites?: readonly JsonSuite[];
  readonly specs?: ReadonlyArray<{ tests?: ReadonlyArray<{ results?: readonly JsonResult[] }> }>;
}

/** Every line a test's results hold in Playwright's JSON report: what each wrote to stdout and stderr, and its errors. */
const capturedBy = (suite: JsonSuite): string[] => [
  ...(suite.specs ?? []).flatMap((spec) =>
    (spec.tests ?? []).flatMap((test) =>
      (test.results ?? []).flatMap((result) => [
        ...(result.stdout ?? []).map((entry) => entry.text ?? ""),
        ...(result.stderr ?? []).map((entry) => entry.text ?? ""),
        ...(result.errors ?? []).map((error) => error.message ?? ""),
      ])
    )
  ),
  ...(suite.suites ?? []).flatMap(capturedBy),
];

const reporterOnly = JSON.stringify([[reporterFile]]);

describe("autometa's reporter for playwright (D-136)", () => {
  it(
    "prints the cafe failure as the standalone runtime does, the console line under its step, when it is the only reporter",
    async () => {
      const { output, raw, dir, code } = await drive({ name: "alone", reporters: reporterOnly });
      expect(code, output).toBe(1);
      // The console line is its text: Playwright's workers colour the values in it, and the reporter does not pass that on. (The assertion
      // library's own green and red in the error's message stay, as they do in the standalone runtime.)
      expect(raw).toContain("        placed order 201\n");

      const block = blockOf(output);
      expect(block[0]).toBe("Feature: Orders share what a scenario created");
      expect(block[1]).toMatch(/^ {2}✗ Scenario: Steps share the order an earlier step placed \(\d+ ms\)$/u);
      // The console line is under the step that was running, which is the failing one.
      const failing = block.findIndex((line) => line.startsWith("    ✗ Then the order was accepted"));
      expect(block[failing]).toBe(`    ✗ Then the order was accepted  ${FEATURE}:6`);
      expect(block[failing + 1]).toBe("        placed order 201");
      expect(block[failing + 3]).toBe("        EnsureError: ensure(received).toBe(expected)");
      // Autometa's own hooks are not rows, and the user's passed hook has nothing to show.
      expect(block.join("\n")).not.toMatch(/(?:Before|After)\b/u);
      expect(block.filter((line) => line.startsWith("    ○"))).toEqual([
        "    ○ And the order total is 8",
        "    ○ And the bill is 8",
        "    ○ And the customer is still Maya",
      ]);
      expect(output).toMatch(/^Total: 1 \| Failed: 1 \| Duration: /mu);

      // The page shows what the run shows: its block, and the summary line under it.
      const lines = output.split("\n");
      const printed = lines.slice(
        lines.findIndex((line) => line.startsWith("Feature: Orders")),
        lines.findIndex((line) => line.startsWith("Total: ")) + 1
      );
      const onPage = runnersPage
        .split("```text\n")
        .map((part) => part.split("\n```")[0] ?? "")
        .find((part) => part.startsWith("Feature: Orders share what a scenario created"));
      expect(onPage, "The Playwright section of runners.md has a block of the reporter's output").toBeDefined();
      expect(same(onPage ?? ""), `The block on the page differs from what the run prints:\n${printed.join("\n")}`).toBe(same(printed.join("\n")));

      // The same block as the standalone runtime prints for the same project.
      const standalone = await run([cliBin, "run", "--standalone"], dir, {
        ...cleanEnv(),
        NO_COLOR: "1",
        AUTOMETA_CACHE_DIR: join(dir, ".cache-standalone"),
      });
      expect(block.map(same)).toEqual(blockOf(stripVTControlCharacters(standalone.output)).map(same));
    },
    240_000
  );

  it(
    "prints it once when the html reporter runs beside it, and the html report is written",
    async () => {
      const { output, dir } = await drive({
        name: "beside-html",
        reporters: JSON.stringify([[reporterFile], ["html", { open: "never", outputFolder: "html-report" }]]),
      });
      expect(output.split("\n").filter((line) => line.includes("Then the order was accepted"))).toHaveLength(1);
      expect(output.split("\n").filter((line) => line.startsWith("Feature: Orders"))).toHaveLength(1);
      expect(existsSync(join(dir, "html-report", "index.html"))).toBe(true);
      // The html reporter prints nothing of its own when it is not the only one: no `list` rows, no "serving" line.
      expect(output).not.toContain("Serving HTML report");
    },
    240_000
  );

  it(
    "names the project when a run has more than one, and draws a plain test in the same layout with no keywords",
    async () => {
      const { output } = await drive({
        name: "two-projects",
        reporters: reporterOnly,
        extraConfig: `  projects: [{ name: "alpha" }, { name: "beta" }],\n`,
        withPlain: true,
      });
      expect(output).toMatch(/^ {2}✗ Scenario: Steps share the order an earlier step placed \[alpha\] \(\d+ ms\)$/mu);
      expect(output).toMatch(/^ {2}✗ Scenario: Steps share the order an earlier step placed \[beta\] \(\d+ ms\)$/mu);
      expect(output).toMatch(/^Till$/mu);
      expect(output).toMatch(/^ {2}✓ adds up \[alpha\] \(\d+ ms\)$/mu);
      expect(output).toMatch(/^ {2}✓ adds up \[beta\] \(\d+ ms\)$/mu);
      expect(output).toMatch(/^Total: 4 \| Passed: 2 \| Failed: 2 \| Duration: /mu);
    },
    240_000
  );

  it(
    "masks a secret the run knows in what a step prints, in the reporter's output and in what Playwright captured",
    async () => {
      const token = "relay-token-not-real-0042";
      const { output, raw, dir } = await drive({
        name: "secret",
        reporters: JSON.stringify([[reporterFile], ["json", { outputFile: "results.json" }]]),
        // A variable whose name looks like a secret is registered with the redactor when the run starts, in every worker.
        env: { RELAY_TOKEN: token },
        // Playwright puts the repository's diff in the report's config when it runs on CI (`metadata.gitDiff`), and a diff that adds
        // this very test holds the token as the source writes it. That is Playwright's own echo of a file, not a console line.
        extraConfig: `  metadata: { gitDiff: "+const token = '${token}';" },\n`,
        files: {
          "features/relay.feature": `Feature: The relay\n\n  Scenario: The relay is called\n    Given the customer is Maya\n    Then the relay is called\n    And the order total is 8\n    Then the order was accepted\n`,
          "specs/relay.entry.mjs": `import "../features/relay.feature";\n`,
        },
      });
      expect(raw).not.toContain(token);
      expect(output).toContain("calling the relay with ‹RELAY_TOKEN›");
      expect(output).toContain("relay answered for ‹RELAY_TOKEN›");
      // What Playwright captured of the tests (the stdout, stderr and errors of each result: its JSON report holds what its HTML report
      // shows) has no secret either. The report's `config` is not part of this: see the `metadata` above.
      const captured = capturedBy(JSON.parse(readFileSync(join(dir, "results.json"), "utf8")) as JsonSuite);
      expect(captured.join("\n")).toContain("‹RELAY_TOKEN›");
      expect(captured.join("\n")).not.toContain(token);
    },
    240_000
  );

  it("is found through the package's ./reporter export, for an import and for a require", async () => {
    // Node resolves the package's own name from inside it (a self-reference), through `exports`.
    const check = (command: string[]): Promise<{ code: number; output: string }> => run(command, packageDir, cleanEnv());
    const esm = await check([
      "--input-type=module",
      "-e",
      `const { default: Reporter } = await import("@autometa/playwright-loader/reporter"); console.log(new Reporter().printsToStdio());`,
    ]);
    expect(esm.output.trim()).toBe("true");
    const cjs = await check([
      "-e",
      `const loaded = require("@autometa/playwright-loader/reporter"); const Reporter = loaded.default ?? loaded; console.log(new Reporter().printsToStdio());`,
    ]);
    expect(cjs.output.trim()).toBe("true");
  });
});
