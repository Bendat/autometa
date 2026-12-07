#!/usr/bin/env node
/**
 * Type-checks the PUBLISHED shape of every workspace package, the way a consumer sees it.
 *
 * It packs every publishable package with `pnpm pack`, installs the tarballs into a scratch project
 * (workspace dependencies are redirected to the tarballs through `pnpm.overrides`), then compiles one
 * small consumer per module setting with `tsc`:
 *
 *   cjs-node16     CommonJS file ("type": "commonjs"), module/moduleResolution node16
 *   esm-node16     ES module file ("type": "module"),  module/moduleResolution node16
 *   cjs-nodenext   as cjs-node16 with nodenext
 *   esm-nodenext   as esm-node16 with nodenext
 *   node           module commonjs, moduleResolution node ("classic" Node 10 resolution; reads `typesVersions`)
 *   bundler        module esnext, moduleResolution bundler
 *
 * Every consumer imports every `exports` entry of every package (a missing or wrongly-formatted
 * declaration is a compile error such as TS1479 or TS2307) and, for a representative set, a named
 * value that must not resolve to `any` (a broken relative import inside a declaration file silently
 * degrades its exports to `any`).
 *
 * Declaration files are compiled with `skipLibCheck: false`. Errors in third-party declarations are
 * counted but ignored; any error located in an `@autometa/*` declaration or in the consumer fails.
 *
 * Requires packages to be built first (`pnpm build`). Needs network access (or a warm pnpm store) to
 * install the third-party dependencies. Usage:
 *   node scripts/verify-consumer-types.mjs [--dir <scratch dir>] [--keep] [--only <consumer>,...]
 *     [--typescript <version>] [--skip-pack]
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { toPosix } from "./declaration-specifiers.mjs";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(root, "packages");

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const keep = args.includes("--keep");
const skipPack = args.includes("--skip-pack");
const typescriptVersion = option("--typescript") ?? "5.6.3";
const only = option("--only")?.split(",");
const pnpm = process.env.PNPM_BIN ?? "pnpm";

/** Named values that must resolve to a real type (not `any`) through each entry. */
const NAMED_EXPORTS = {
  "@autometa/core": "ensure",
  "@autometa/core/config": "defineConfig",
  "@autometa/core/runner": "CucumberRunner",
  "@autometa/core/executor": "runScenarioExecution",
  "@autometa/executor": "runScenarioExecution",
  "@autometa/executor/internal": "createStepArgumentMatcher",
  "@autometa/http": "HTTP",
  "@autometa/openapi": "loadSpec",
  "@autometa/openapi/generate": "generateOpenapi",
  "@autometa/openapi/runner": "runGenerateOpenapi",
  "@autometa/project": "bind",
  "@autometa/project/pure": "planProject",
  "@autometa/project/runtime": "MANIFEST_ENV_VAR",
  "@autometa/project/rc": "createFeatureScopePlan",
  "@autometa/project/tree": "collectTreeDefinitions",
  "@autometa/project/testing": "materializeProject",
  "@autometa/env": "defineEnv",
  "@autometa/errors": "AutomationError",
  "@autometa/suite-tree": "defineSuite",
  "@autometa/cli": "createCliProgram",
};

/**
 * Errors reported inside our declaration files that come from a third-party dependency's own
 * packaging, which we cannot fix from here. Each is counted and listed, not failed.
 */
const KNOWN_THIRD_PARTY = [
  {
    // @cucumber/messages is ESM-only, so TypeScript < 5.8 refuses to `require` it from a .d.cts.
    // The types still resolve; only the diagnostic is raised.
    pattern: /error TS1479:.*import\("(?!@autometa\/)[^"]+"\)/,
    reason: "a CommonJS declaration imports an ESM-only third-party package (for example @cucumber/messages)",
  },
  {
    // vite 6 ships a reduced CommonJS declaration without the `Plugin` type.
    pattern: /error TS2305: Module '"vite"' has no exported member/,
    reason: "vite's own CommonJS declarations do not export its plugin types",
  },
];

const CONSUMERS = [
  { name: "cjs-node16", type: "commonjs", module: "node16", moduleResolution: "node16" },
  { name: "esm-node16", type: "module", module: "node16", moduleResolution: "node16" },
  { name: "cjs-nodenext", type: "commonjs", module: "nodenext", moduleResolution: "nodenext" },
  { name: "esm-nodenext", type: "module", module: "nodenext", moduleResolution: "nodenext" },
  { name: "node", type: "commonjs", module: "commonjs", moduleResolution: "node" },
  { name: "bundler", type: "module", module: "esnext", moduleResolution: "bundler" },
];

function run(command, commandArgs, cwd, extra = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...extra,
  });
  if (result.error) throw result.error;
  return result;
}

function must(command, commandArgs, cwd) {
  const result = run(command, commandArgs, cwd);
  if (result.status !== 0) {
    console.error(`$ ${command} ${commandArgs.join(" ")}\n${result.stdout}\n${result.stderr}`);
    throw new Error(`${command} ${commandArgs[0]} failed (exit ${result.status})`);
  }
  return result;
}

/** The `exports` subpath keys of a manifest ("." , "./register", ...). */
function subpaths(exportsField) {
  if (!exportsField || typeof exportsField === "string") return ["."];
  const keys = Object.keys(exportsField);
  if (keys.some((key) => key.startsWith("."))) {
    return keys.filter((key) => !key.includes("*") && key !== "./package.json");
  }
  return ["."];
}

const specifier = (name, subpath) => (subpath === "." ? name : `${name}/${subpath.slice(2)}`);

// ---------------------------------------------------------------------------------------------
// 1. Publishable packages
// ---------------------------------------------------------------------------------------------
const packages = [];
for (const dir of readdirSync(packagesDir).sort()) {
  const manifestPath = join(packagesDir, dir, "package.json");
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.private || !manifest.name) continue;
  packages.push({ dir: join(packagesDir, dir), manifest });
}

const scratch =
  option("--dir") !== undefined
    ? resolve(option("--dir"))
    : mkdtempSync(join(tmpdir(), "autometa-consumer-types-"));
const tarballs = join(scratch, "tarballs");
const consumerRoot = join(scratch, "consumer");

// ---------------------------------------------------------------------------------------------
// 2. Pack
// ---------------------------------------------------------------------------------------------
if (!skipPack) {
  rmSync(tarballs, { recursive: true, force: true });
  mkdirSync(tarballs, { recursive: true });
  for (const pkg of packages) {
    must(pnpm, ["pack", "--pack-destination", tarballs], pkg.dir);
  }
}
const tarballFor = (name) => {
  const prefix = `${name.replace("@", "").replace("/", "-")}-`;
  const matches = readdirSync(tarballs).filter(
    (file) => file.startsWith(prefix) && /^\d/.test(file.slice(prefix.length))
  );
  if (matches.length !== 1) throw new Error(`expected one tarball for ${name}, found ${matches.length}`);
  return join(tarballs, matches[0]);
};

// ---------------------------------------------------------------------------------------------
// 3. Install into the scratch project
// ---------------------------------------------------------------------------------------------
rmSync(consumerRoot, { recursive: true, force: true });
mkdirSync(consumerRoot, { recursive: true });
const overrides = {};
const dependencies = {};
for (const pkg of packages) {
  overrides[pkg.manifest.name] = `file:${tarballFor(pkg.manifest.name)}`;
  dependencies[pkg.manifest.name] = `file:${tarballFor(pkg.manifest.name)}`;
}
writeFileSync(
  join(consumerRoot, "package.json"),
  JSON.stringify(
    {
      name: "autometa-consumer-types",
      private: true,
      version: "0.0.0",
      dependencies,
      devDependencies: { typescript: typescriptVersion, "@types/node": "^22.0.0" },
      pnpm: { overrides },
    },
    null,
    2
  )
);
writeFileSync(join(consumerRoot, "pnpm-workspace.yaml"), "packages: []\n");
must(pnpm, ["install", "--ignore-workspace", "--no-frozen-lockfile", "--config.auto-install-peers=true"], consumerRoot);

// ---------------------------------------------------------------------------------------------
// 4. Consumers
// ---------------------------------------------------------------------------------------------
const entries = [];
for (const pkg of packages) {
  for (const subpath of subpaths(pkg.manifest.exports)) {
    entries.push(specifier(pkg.manifest.name, subpath));
  }
}

function sourceFor(consumer) {
  const lines = [
    "// Generated by scripts/verify-consumer-types.mjs",
    "type IsAny<T> = 0 extends 1 & T ? true : false;",
    "",
  ];
  entries.forEach((entry, index) => {
    lines.push(`import type * as m${index} from ${JSON.stringify(entry)};`);
    lines.push(`export type M${index} = typeof m${index};`);
  });
  lines.push("");
  Object.entries(NAMED_EXPORTS).forEach(([entry, name], index) => {
    lines.push(`import * as n${index} from ${JSON.stringify(entry)};`);
    lines.push(
      `export const named${index}: false = null as unknown as IsAny<typeof n${index}.${name}>;`
    );
  });
  if (consumer.type === "commonjs") {
    lines.push("", "// CommonJS require() form");
    lines.push(`import core = require("@autometa/core/config");`);
    lines.push(`export const viaRequire: false = null as unknown as IsAny<typeof core.defineConfig>;`);
  }
  return `${lines.join("\n")}\n`;
}

const results = [];
for (const consumer of CONSUMERS) {
  if (only && !only.includes(consumer.name)) continue;
  const dir = join(consumerRoot, consumer.name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: consumer.type }));
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          module: consumer.module,
          moduleResolution: consumer.moduleResolution,
          target: "ES2022",
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          esModuleInterop: true,
          types: ["node"],
        },
        include: ["index.ts"],
      },
      null,
      2
    )
  );
  // `import x = require()` is only valid when the file is compiled as CommonJS.
  writeFileSync(join(dir, "index.ts"), sourceFor(consumer));
  const tsc = run(
    process.execPath,
    [join(consumerRoot, "node_modules", "typescript", "bin", "tsc"), "-p", dir],
    consumerRoot
  );
  const output = `${tsc.stdout}${tsc.stderr}`;
  const errors = output.split("\n").filter((line) => /error TS\d+/.test(line));
  const inAutometa = errors.filter(
    (line) => !line.includes("node_modules") || /[/\\]@autometa[/\\]/.test(line)
  );
  const known = inAutometa.filter((line) => KNOWN_THIRD_PARTY.some(({ pattern }) => pattern.test(line)));
  const ours = inAutometa.filter((line) => !known.includes(line));
  results.push({ consumer, errors, ours, known });
}

let failed = false;
console.log(`\nconsumer type-check: ${entries.length} entries, TypeScript ${typescriptVersion}`);
for (const { consumer, errors, ours, known } of results) {
  const status = ours.length === 0 ? "ok" : "FAIL";
  console.log(
    `  ${status.padEnd(4)} ${consumer.name.padEnd(13)} (module ${consumer.module}, moduleResolution ${consumer.moduleResolution}, ${consumer.type})` +
      (errors.length > ours.length + known.length
        ? `, ${errors.length - ours.length - known.length} error(s) inside third-party declarations ignored`
        : "") +
      (known.length > 0 ? `, ${known.length} known third-party limitation(s)` : "")
  );
  if (ours.length > 0) {
    failed = true;
    for (const line of ours.slice(0, 40)) console.log(`       ${line}`);
    if (ours.length > 40) console.log(`       ... ${ours.length - 40} more`);
  }
}

const seen = new Set(results.flatMap(({ known }) => known.map((line) => KNOWN_THIRD_PARTY.find(({ pattern }) => pattern.test(line)).reason)));
for (const reason of seen) console.log(`note: known third-party limitation: ${reason}`);

if (!keep && option("--dir") === undefined) rmSync(scratch, { recursive: true, force: true });
else console.log(`scratch kept at ${toPosix(scratch)}`);
if (failed) process.exit(1);
