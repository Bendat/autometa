#!/usr/bin/env node
/**
 * Loads the BUILT entry points of every publishable workspace package in plain
 * Node: `import()` for the ESM condition and `require()` for the CJS condition.
 *
 * This catches packaging bugs that bundlers and vitest hide, e.g. named imports
 * from CommonJS dependencies in ESM output, or a `require` export that points
 * at a file Node treats as ESM (package.json "type": "module" + .js).
 *
 * Requires packages to be built first (`pnpm build`). Usage:
 *   node scripts/verify-package-entrypoints.mjs [packageName ...]
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(root, "packages");
const only = new Set(process.argv.slice(2));

/** Returns the subpath keys ("." , "./register", ...) declared in `exports`. */
function subpaths(exportsField) {
  if (!exportsField || typeof exportsField === "string") return ["."];
  const keys = Object.keys(exportsField);
  if (keys.some((key) => key.startsWith("."))) {
    return keys.filter((key) => !key.includes("*") && key !== "./package.json");
  }
  return ["."];
}

/** Collects every file path referenced under an exports target. */
function targets(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") {
    for (const v of Object.values(value)) targets(v, out);
  }
  return out;
}

/** Collects the file paths reached through a `require` condition. */
function requireTargets(value, underRequire = false, out = []) {
  if (typeof value === "string") {
    if (underRequire) out.push(value);
  } else if (value && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      requireTargets(v, underRequire || key === "require", out);
    }
  }
  return out;
}

function specifier(name, subpath) {
  return subpath === "." ? name : `${name}/${subpath.slice(2)}`;
}

// Packages are resolved through their own name (self-reference), so the real
// `exports` conditions are exercised exactly as a consumer would hit them.
function load(cwd, mode, spec) {
  const code =
    mode === "esm"
      ? `import(${JSON.stringify(spec)}).then(()=>process.exit(0),(e)=>{console.error(e&&e.stack||e);process.exit(1)})`
      : `try{require(${JSON.stringify(spec)})}catch(e){console.error(e&&e.stack||e);process.exit(1)}`;
  const nodeArgs = [];
  // Node >= 20.19 / 22.12 can require() ES modules, which would hide a
  // `require` export that points at ESM (and breaks on older Node 20.x).
  if (
    mode === "cjs" &&
    process.allowedNodeEnvironmentFlags.has("--no-experimental-require-module")
  ) {
    nodeArgs.push("--no-experimental-require-module");
  }
  return spawnSync(process.execPath, [...nodeArgs, "-e", code], {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
  });
}

// Executor adapters register suites against a test runner's globals, so they
// can only be evaluated inside that runner. We still verify that their targets
// exist and parse as the module system Node will pick for them.
const RUNNER_BOUND = new Set([
  "@autometa/jest-executor",
  "@autometa/vitest-executor",
]);

function syntaxCheck(cwd, file) {
  return spawnSync(process.execPath, ["--check", join(cwd, file)], {
    cwd,
    encoding: "utf8",
  });
}

/**
 * Packages whose `typesVersions` still point at `src/**` although `files` publishes only `dist`.
 * Under `moduleResolution: "node"` an installed copy of these cannot find its types. Fixing them is
 * tracked separately; the list may only shrink, and a package that no longer needs its entry here
 * fails the check until it is removed.
 */
const SRC_TYPES_VERSIONS = new Set([
  "@autometa/errors",
  "@autometa/openapi",
  "@autometa/project",
]);

/** True when `file` is covered by a `files` entry (a file or a directory), as npm packs it. */
function isPublished(files, file) {
  const normalized = file.replace(/^\.\//, "");
  return files.some((entry) => {
    const published = entry.replace(/^\.\//, "").replace(/\/+$/, "");
    return normalized === published || normalized.startsWith(`${published}/`);
  });
}

const failures = [];
let checked = 0;

for (const dir of readdirSync(packagesDir).sort()) {
  const cwd = join(packagesDir, dir);
  const manifestPath = join(cwd, "package.json");
  if (!existsSync(manifestPath)) continue;
  const pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (pkg.private || !pkg.name) continue;
  if (only.size > 0 && !only.has(pkg.name)) continue;

  for (const file of targets(pkg.exports)) {
    if (!existsSync(join(cwd, file))) {
      failures.push(
        `${pkg.name}: exports target ${file} does not exist (not built?)`
      );
    }
  }

  // `typesVersions` is what `moduleResolution: "node"` consumers read. Its targets must be built and
  // must be inside what `files` publishes, or an installed package has no types for them (the
  // workspace hides this, because `src` exists locally).
  if (pkg.typesVersions && Array.isArray(pkg.files)) {
    const unpublished = targets(pkg.typesVersions).filter(
      (file) => !isPublished(pkg.files, file)
    );
    if (SRC_TYPES_VERSIONS.has(pkg.name)) {
      if (unpublished.length === 0) {
        failures.push(
          `${pkg.name}: its typesVersions are fine now; remove it from SRC_TYPES_VERSIONS in this script`
        );
      }
    } else {
      for (const file of unpublished) {
        failures.push(
          `${pkg.name}: typesVersions target ${file} is not published (files: ${pkg.files.join(", ")}); point it at the built declaration under dist`
        );
      }
    }
    for (const file of targets(pkg.typesVersions)) {
      if (isPublished(pkg.files, file) && !existsSync(join(cwd, file))) {
        failures.push(`${pkg.name}: typesVersions target ${file} does not exist (not built?)`);
      }
    }
  }

  // Static guard for the "type": "module" + require -> .js pattern, independent
  // of the Node version running this script.
  if (pkg.type === "module") {
    for (const file of requireTargets(pkg.exports)) {
      if (file.endsWith(".js")) {
        failures.push(
          `${pkg.name}: "require" export ${file} is ESM ("type": "module"); use a .cjs file`
        );
      }
    }
  }

  if (RUNNER_BOUND.has(pkg.name)) {
    for (const file of new Set(targets(pkg.exports).filter((f) => /\.c?js$/.test(f)))) {
      checked += 1;
      const result = syntaxCheck(cwd, file);
      if (result.status !== 0) {
        failures.push(`${pkg.name}: ${file} failed syntax check:\n    ${(result.stderr || "").trim().split("\n").slice(0, 6).join("\n    ")}`);
      }
    }
    continue;
  }

  for (const subpath of subpaths(pkg.exports)) {
    const spec = specifier(pkg.name, subpath);
    for (const mode of ["esm", "cjs"]) {
      checked += 1;
      const result = load(cwd, mode, spec);
      if (result.status !== 0) {
        const detail = (result.error?.message ?? result.stderr ?? "")
          .trim()
          .split("\n")
          .slice(0, 6)
          .join("\n    ");
        failures.push(
          `${spec} [${mode === "esm" ? "import()" : "require()"}] failed:\n    ${detail}`
        );
      }
    }
  }
}

if (failures.length > 0) {
  console.error(`\nverify-package-entrypoints: ${failures.length} failure(s)\n`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`verify-package-entrypoints: ${checked} entry point loads OK`);
