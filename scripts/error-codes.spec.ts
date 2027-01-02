import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { checkRegistry, scanSources, type Rule, type SourceFile } from "./error-codes";
import { PERF_STAGED } from "./perf-staged";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const docPath = join(repoRoot, "documentation", "website", "docs", "reference", "technical", "error-codes.md");

/** Environment variables (and similar names) that start with `AUTOMETA_` but are not codes. */
const ENV_VARS = new Set([
  "AUTOMETA_BRIDGE_DEBUG",
  "AUTOMETA_CACHE_DIR",
  "AUTOMETA_CONFIG",
  "AUTOMETA_CONFORMANCE",
  "AUTOMETA_CONSOLE",
  "AUTOMETA_DEBUG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_ENV",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_FEATURES",
  "AUTOMETA_HOME",
  "AUTOMETA_KIT_TRACE",
  "AUTOMETA_MANIFEST",
  "AUTOMETA_NO_EXCLUDE",
  "AUTOMETA_PERF_WORKER",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_REPEAT",
  "AUTOMETA_RETRIES",
  "AUTOMETA_RUN_ID",
  "AUTOMETA_STACK",
  "AUTOMETA_STRICT",
  "AUTOMETA_TAGS",
  "AUTOMETA_WATCH",
  "AUTOMETA_WATCH_SESSION",
  "AUTOMETA_WORKER",
  "AUTOMETA_WORKERS",
]);

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", ".turbo"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/;

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (SOURCE_FILE.test(name) && !TEST_FILE.test(name)) yield full;
  }
}

function packageSources(): SourceFile[] {
  const files: SourceFile[] = [];
  const packagesDir = join(repoRoot, "packages");
  for (const pkg of readdirSync(packagesDir)) {
    const srcDir = join(packagesDir, pkg, "src");
    try {
      if (!statSync(srcDir).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const file of walk(srcDir)) {
      files.push({ path: relative(repoRoot, file).split(sep).join("/"), text: readFileSync(file, "utf8") });
    }
  }
  return files;
}

/** One well-formed section. */
const section = (code: string, status: string, anchor = code.toLowerCase()): string =>
  [
    `### \`${code}\` {#${anchor}}`,
    "",
    `**Status:** ${status}.`,
    "",
    "**Meaning.** m",
    "**Emitted by.** e",
    "**Message.** x",
    "**Triggered by.** t",
    "**Fix.** f",
    "",
  ].join("\n");

const src = (text: string): SourceFile[] => [{ path: "packages/x/src/a.ts", text }];
const rulesOf = (docs: string, sources: SourceFile[], envVars: ReadonlySet<string> = new Set()): Rule[] =>
  checkRegistry({ docs, sources, envVars }).map((problem) => problem.rule);

describe("checkRegistry rules (fixtures)", () => {
  it("accepts a consistent page", () => {
    const docs = [section("AM1001", "emitted"), section("AM2101", "planned"), section("AUTOMETA_X_Y", "pending")].join("\n");
    expect(rulesOf(docs, src('export const A = "AM1001";'))).toEqual([]);
  });

  it("missing-section: a code in source with no section", () => {
    const problems = checkRegistry({ docs: section("AM1001", "emitted"), sources: src('"AM1001"; "AM1002";') });
    expect(problems.map((p) => [p.rule, p.code])).toEqual([["missing-section", "AM1002"]]);
  });

  it("missing-section: a code held in a constants table is found like any other", () => {
    // How @autometa/gherkin lists its step-data codes: an emitted code with no section must fail.
    const sources = src('export const CODES = {\n  first: "AM3301",\n  second: "AM3303",\n} as const;');
    const problems = checkRegistry({ docs: section("AM3301", "emitted"), sources });
    expect(problems.map((p) => [p.rule, p.code])).toEqual([["missing-section", "AM3303"]]);
  });

  it("missing-section: a descriptive code and a template family are found too", () => {
    const sources = src('const a = "AUTOMETA_FOO_BAR"; const b = `AUTOMETA_TAG_${x}`;');
    const codes = checkRegistry({ docs: "", sources }).map((p) => p.code);
    expect(codes).toEqual(["AUTOMETA_FOO_BAR", "AUTOMETA_TAG"]);
  });

  it("emitted-without-source: an emitted section no source emits", () => {
    expect(rulesOf(section("AM1001", "emitted"), src("export {};"))).toEqual(["emitted-without-source"]);
  });

  it("stale-marker: a planned section whose code is already in source", () => {
    expect(rulesOf(section("AM1001", "planned"), src('"AM1001"'))).toEqual(["stale-marker"]);
  });

  it("stale-marker: a pending section whose code is already in source", () => {
    expect(rulesOf(section("AUTOMETA_FOO", "pending"), src('"AUTOMETA_FOO"'))).toEqual(["stale-marker"]);
  });

  it("retired: a section no source emits is consistent", () => {
    expect(rulesOf(section("AM1001", "retired"), src("export {};"))).toEqual([]);
  });

  it("stale-marker: a retired section whose code source emits again", () => {
    expect(rulesOf(section("AM1001", "retired"), src('"AM1001"'))).toEqual(["stale-marker"]);
  });

  it("unknown-status: a status that is not emitted, planned, pending or retired", () => {
    expect(rulesOf(section("AM1001", "shipped"), src('"AM1001"'))).toEqual(["unknown-status"]);
  });

  it("missing-part: a section without its Fix part", () => {
    const docs = section("AM1001", "emitted").replace("**Fix.** f\n", "");
    expect(rulesOf(docs, src('"AM1001"'))).toEqual(["missing-part"]);
  });

  it("bad-anchor: an upper-case anchor", () => {
    expect(rulesOf(section("AM1001", "emitted", "AM1001"), src('"AM1001"'))).toEqual(["bad-anchor"]);
  });

  it("bad-index-link: an index link to a code with no section", () => {
    const docs = `| [\`AM1009\`](#am1009) |\n\n${section("AM1001", "emitted")}`;
    expect(rulesOf(docs, src('"AM1001"'))).toEqual(["bad-index-link"]);
  });

  it("env var: an AUTOMETA_ environment variable is skipped, not demanded as a code", () => {
    const sources = src('const v = "AUTOMETA_CONFIG"; process.env["AUTOMETA_TAGS"];');
    expect(rulesOf("", sources, new Set(["AUTOMETA_CONFIG", "AUTOMETA_TAGS"]))).toEqual([]);
    // Without the list the same strings are codes: the skip is what makes it pass.
    expect(rulesOf("", sources)).toEqual(["missing-section", "missing-section"]);
  });

  it("env var: names in comments, process.env.X and __KEYS__ are never codes", () => {
    const sources = src("// AUTOMETA_CONFIG\nprocess.env.AUTOMETA_TAGS;\nconst k = \"__AUTOMETA_STEP_SCOPE__\";");
    expect(scanSources(sources, new Set())).toEqual([]);
  });
});

describe("error-code registry (real repo)", () => {
  it("finds the codes the registry was written from", () => {
    // Guards the scanner: if it finds nothing, the repo check below passes vacuously.
    const codes = new Set(scanSources(packageSources(), ENV_VARS).map((entry) => entry.code));
    for (const code of ["AM1001", "AM1004", "AM1006", "AM1201", "AM2108", "AM5001", "AM1007", "AM2402", "AM3101", "AM3102", "AM3103", "AM3105", "AM3106", "AM3203", "AM3204", "AM3205", "AM3206", "AM3207"]) {
      expect(codes, `${code} should be found in package source`).toContain(code);
    }
  });

  it("finds no descriptive AUTOMETA_ code in package source: every code is an AM code (D-115)", () => {
    const descriptive = scanSources(packageSources(), ENV_VARS)
      .map((entry) => entry.code)
      .filter((code) => code.startsWith("AUTOMETA_"));
    expect(descriptive).toEqual([]);
  });

  it("has no problems: every code has a section, and no section is stale", () => {
    const docs = readFileSync(docPath, "utf8");
    const problems = checkRegistry({ docs, sources: packageSources(), envVars: ENV_VARS });
    // A perf code with no section yet is staged, not missing (D-227): the command PR documents it.
    const unstaged = problems.filter((problem) => !(problem.rule === "missing-section" && PERF_STAGED.has(problem.code)));
    expect(unstaged.map((problem) => problem.message)).toEqual([]);
  });
});
