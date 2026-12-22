#!/usr/bin/env node
/**
 * Runs a feature from an install, the way a project that follows the installation page would.
 *
 * `verify-consumer-types.mjs` checks that the published packages type-check. This one checks that they
 * RUN: it packs every publishable package with `pnpm pack`, then builds one scratch project per host,
 * each listing what the installation page says to list and nothing else:
 *
 *   standalone   @autometa/autometa
 *   vitest       @autometa/autometa, @autometa/vitest-plugins, vitest
 *   jest         @autometa/autometa, @autometa/jest-transformer, jest
 *   playwright   @autometa/autometa, @autometa/playwright-loader, @playwright/test
 *
 * (and `typescript`, as every project has it). Each project has one root, one step file and one feature.
 * It is installed with pnpm and again with npm, and must run the feature to one passed scenario. Two more
 * projects are the Vitest project on other versions, installed with pnpm alone: `vitest-floor` on the oldest
 * Vitest the peer ranges allow, and `vitest-current` on the major the workspace develops on.
 * The standalone project must also answer `autometa --version`, which has to work from `@autometa/autometa`
 * alone.
 *
 * The workspace's own `@autometa/*` dependencies are redirected to the tarballs through the package
 * manager's override field. An override adds no direct dependency, so pnpm's layout stays strict: a
 * project sees only what it lists, and a generated module that imports a package the project does not
 * list fails here as it would for a user. Third-party packages come from the registry.
 *
 * Yarn Plug'n'Play is tried once, for the Vitest project, with `--yarn`. That try is reported and never
 * fails the run: the installation page says what was seen.
 *
 * Requires packages to be built first (`pnpm build`) and network access (or a warm package-manager
 * cache). Usage:
 *   node scripts/verify-consumer-install.mjs [--dir <scratch dir>] [--keep] [--skip-pack]
 *     [--only <project>,...] [--pm pnpm,npm] [--yarn]
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { packAll, pnpm, publishablePackages, run, tarballFor as tarballIn } from "./consumer-pack.mjs";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const keep = args.includes("--keep");
const skipPack = args.includes("--skip-pack");
const tryYarn = args.includes("--yarn");
const only = option("--only")?.split(",");
const managers = option("--pm")?.split(",") ?? ["pnpm", "npm"];
const YARN = "yarn@4.9.2";

/** The third-party versions the projects install. Ranges the packages' peer dependencies allow. */
const THIRD_PARTY = {
  typescript: "^5.6.3",
  vitest: "^3.2.0",
  jest: "^29.7.0",
  "@playwright/test": "^1.49.0",
};

/** The lower bound of the `vitest` peer range of `@autometa/vitest-plugins` and `@autometa/vitest-executor`. */
const VITEST_FLOOR = "1.0.0";

/** The Vitest line the workspace develops on. */
const VITEST_CURRENT = "^4.1.0";

const FEATURE = `Feature: Adding

  Scenario: Two and two
    Given nothing else
    Then 2 plus 2 is 4
`;

/** The step file of an ES module project (standalone, Vitest, Playwright). */
const ESM_STEPS = `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, Then } = root;

Given("nothing else", () => {});

Then("{int} plus {int} is {int}", (a, b, total, { ensure }) => {
  ensure(a + b).toBe(total);
});
`;

/** The step file of a CommonJS project (Jest). */
const CJS_STEPS = `const { defineSuite } = require("@autometa/autometa");

const root = defineSuite({});
const { Given, Then } = root;

Given("nothing else", () => {});

Then("{int} plus {int} is {int}", (a, b, total, { ensure }) => {
  ensure(a + b).toBe(total);
});
`;

const esmConfig = (runner) => `import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: { runner: "${runner}", roots: { features: ["features"], steps: ["steps"] } },
});
`;

const cjsConfig = (runner) => `const { defineConfig } = require("@autometa/autometa/config");

module.exports = defineConfig({
  default: { runner: "${runner}", roots: { features: ["features"], steps: ["steps"] } },
});
`;

/**
 * Each project: what it lists (`own`: tarballs of ours; `thirdParty`: names from THIRD_PARTY), its files,
 * and how to run it. `command` gets the package manager's name and returns `[command, args]`. `versions`
 * replaces THIRD_PARTY ranges, and `managers` limits the package managers the project is installed with.
 */
const PROJECTS = [
  {
    name: "standalone",
    type: "module",
    own: ["@autometa/autometa"],
    thirdParty: ["typescript"],
    files: {
      "autometa.config.js": esmConfig("vitest"),
      "steps/suite.js": ESM_STEPS,
      "features/add.feature": FEATURE,
    },
    command: (pm) => (pm === "pnpm" ? [pnpm, ["exec", "autometa", "run", "--standalone"]] : ["npm", ["exec", "--no", "--", "autometa", "run", "--standalone"]]),
  },
  {
    name: "vitest",
    type: "module",
    own: ["@autometa/autometa", "@autometa/vitest-plugins"],
    thirdParty: ["typescript", "vitest"],
    files: {
      "autometa.config.js": esmConfig("vitest"),
      "steps/suite.js": ESM_STEPS,
      "features/add.feature": FEATURE,
      "vitest.config.js": `import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["features/**/*.feature"] },
});
`,
    },
    command: () => [process.execPath, ["node_modules/vitest/vitest.mjs", "run"]],
  },
  {
    name: "jest",
    type: "commonjs",
    own: ["@autometa/autometa", "@autometa/jest-transformer"],
    thirdParty: ["typescript", "jest"],
    files: {
      "autometa.config.cjs": cjsConfig("jest"),
      "steps/suite.cjs": CJS_STEPS,
      "features/add.feature": FEATURE,
      "jest.config.cjs": `module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["<rootDir>/features/**/*.feature"],
  moduleFileExtensions: ["js", "cjs", "json", "feature"],
  transform: { "^.+\\\\.feature$": "@autometa/jest-transformer" },
};
`,
    },
    command: () => [process.execPath, ["node_modules/jest/bin/jest.js", "--no-cache"]],
  },
  {
    name: "playwright",
    type: "module",
    own: ["@autometa/autometa", "@autometa/playwright-loader"],
    thirdParty: ["typescript", "@playwright/test"],
    files: {
      "autometa.config.js": esmConfig("playwright"),
      "steps/suite.js": ESM_STEPS,
      "features/add.feature": FEATURE,
      "features.spec.js": `import "./features/add.feature";\n`,
      "playwright.config.js": `import { defineConfig } from "@playwright/test";

export default defineConfig({ testDir: ".", testMatch: "features.spec.js", workers: 1, retries: 0, reporter: "list" });
`,
    },
    command: () => [
      process.execPath,
      ["--import", "@autometa/playwright-loader/register", "node_modules/@playwright/test/cli.js", "test"],
    ],
  },
];

/** Output that says the one scenario passed, for each host's reporter. */
const PASSED = /\b1 passed\b|1 scenario(?:s)? passed|\b1 passing\b|Scenarios?:\s*1 passed|✓.*Two and two/iu;

const vitestProject = PROJECTS.find((project) => project.name === "vitest");
for (const [name, vitest] of [["vitest-floor", VITEST_FLOOR], ["vitest-current", VITEST_CURRENT]]) {
  PROJECTS.push({ ...vitestProject, name, versions: { vitest }, managers: ["pnpm"] });
}

const packages = publishablePackages();
const scratch =
  option("--dir") !== undefined
    ? resolve(option("--dir"))
    : mkdtempSync(join(tmpdir(), "autometa-consumer-install-"));
const tarballs = join(scratch, "tarballs");
mkdirSync(scratch, { recursive: true });

if (!skipPack) packAll(packages, tarballs);
const tarballFor = (name) => tarballIn(tarballs, name);

/** `file:` specs for every package of ours: the overrides, and the direct dependencies a project lists. */
const specs = Object.fromEntries(packages.map((pkg) => [pkg.manifest.name, `file:${tarballFor(pkg.manifest.name)}`]));

/** Writes a project's files and manifest for a package manager and returns its folder. */
function writeProject(project, pm) {
  const dir = join(scratch, `${project.name}-${pm}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const dependencies = {};
  for (const name of project.own) dependencies[name] = specs[name];
  const devDependencies = {};
  for (const name of project.thirdParty) devDependencies[name] = project.versions?.[name] ?? THIRD_PARTY[name];
  const manifest = {
    name: `autometa-consumer-${project.name}`,
    private: true,
    version: "0.0.0",
    type: project.type,
    dependencies,
    devDependencies,
  };
  if (pm === "pnpm") manifest.pnpm = { overrides: specs };
  if (pm === "npm") manifest.overrides = specs;
  if (pm === "yarn") {
    manifest.resolutions = specs;
    manifest.packageManager = YARN;
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, null, 2));
  if (pm === "pnpm") writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages: []\n");
  if (pm === "yarn") {
    writeFileSync(join(dir, "yarn.lock"), "");
    writeFileSync(join(dir, ".yarnrc.yml"), "nodeLinker: pnp\nenableImmutableInstalls: false\nenableTelemetry: false\n");
  }
  for (const [file, text] of Object.entries(project.files)) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

const env = { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" };
for (const name of Object.keys(env)) {
  if (name.startsWith("AUTOMETA_")) delete env[name];
}

const lastLines = (text, count) =>
  text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-count);

/** Installs a project and runs it. Returns `{ ok, notes }`; `notes` are the lines worth showing on a failure. */
function install(project, pm) {
  const dir = writeProject(project, pm);
  const install =
    pm === "pnpm"
      ? run(pnpm, ["install", "--ignore-workspace", "--no-frozen-lockfile", "--config.auto-install-peers=true"], dir, { env })
      : pm === "npm"
        ? run("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], dir, { env })
        : run("corepack", [YARN, "install"], dir, { env });
  if (install.status !== 0) {
    return { ok: false, notes: ["install failed", ...lastLines(`${install.stdout}\n${install.stderr}`, 8)] };
  }

  const notes = [];
  let ok = true;

  if (project.name === "standalone") {
    const version =
      pm === "pnpm"
        ? run(pnpm, ["exec", "autometa", "--version"], dir, { env })
        : run("npm", ["exec", "--no", "--", "autometa", "--version"], dir, { env });
    // Core's bin and the CLI's call one entry, so `--version` prints the version and exits 0 from either.
    if (version.status !== 0 || !/\d+\.\d+\.\d+/u.test(`${version.stdout}${version.stderr}`)) {
      ok = false;
      notes.push(
        `autometa --version from @autometa/autometa alone exited ${version.status}`,
        ...lastLines(`${version.stdout}\n${version.stderr}`, 6)
      );
    }
  }

  let command;
  if (pm === "yarn") {
    command = ["corepack", [YARN, "node", ...project.command("npm")[1]]];
    if (project.name === "vitest") command = ["corepack", [YARN, "run", "vitest", "run"]];
  } else {
    command = project.command(pm);
  }
  const result = run(command[0], command[1], dir, { env });
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.status !== 0 || !PASSED.test(output)) {
    ok = false;
    notes.push(`run exited ${result.status}${result.status === 0 ? " but did not report one passed scenario" : ""}`, ...lastLines(output, 12));
  }
  return { ok, notes };
}

const results = [];
for (const project of PROJECTS) {
  if (only && !only.includes(project.name)) continue;
  for (const pm of managers) {
    if (project.managers && !project.managers.includes(pm)) continue;
    console.log(`... ${project.name} with ${pm}`);
    results.push({ project: project.name, pm, ...install(project, pm) });
  }
}

let yarnResult;
if (tryYarn) {
  console.log("... vitest with yarn (Plug'n'Play), not gating");
  yarnResult = install(vitestProject, "yarn");
}

console.log("\nconsumer install: each project lists @autometa/autometa, its host package and the host");
let failed = false;
for (const { project, pm, ok, notes } of results) {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${project.padEnd(14)} ${pm}`);
  if (!ok) {
    failed = true;
    for (const line of notes) console.log(`       ${line}`);
  }
}
if (yarnResult) {
  console.log(`  ${yarnResult.ok ? "ok  " : "seen"} ${"vitest".padEnd(14)} yarn PnP (does not gate)`);
  if (!yarnResult.ok) for (const line of yarnResult.notes) console.log(`       ${line}`);
}

if (!keep) rmSync(scratch, { recursive: true, force: true });
else console.log(`scratch kept at ${scratch.replace(/\\/gu, "/")}`);
if (failed) process.exit(1);
