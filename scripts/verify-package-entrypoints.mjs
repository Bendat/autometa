#!/usr/bin/env node
/**
 * Loads the BUILT entry points of every publishable workspace package in plain
 * Node: `import()` for the ESM condition and `require()` for the CJS condition.
 *
 * This catches packaging bugs that bundlers and vitest hide, e.g. named imports
 * from CommonJS dependencies in ESM output, or a `require` export that points
 * at a file Node treats as ESM (package.json "type": "module" + .js).
 *
 * It also checks the declarations each condition points at: `import` must resolve to `.d.ts` and
 * `require` to `.d.cts` (the CommonJS declarations), every relative import inside those files must
 * carry its extension and exist, and every subpath must be reachable through `typesVersions` for
 * `moduleResolution: "node"`.
 *
 * Requires packages to be built first (`pnpm build`). Usage:
 *   node scripts/verify-package-entrypoints.mjs [packageName ...]
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { relativeSpecifiers, toPosix } from "./declaration-specifiers.mjs";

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


/**
 * Checks the `types` of each module-format condition. `exports` must look like
 * `{ import: { types: "x.d.ts", default: "x.js" }, require: { types: "x.d.cts", default: "x.cjs" } }`
 * (at the top level or under each subpath), so a `require()` consumer under `node16`/`nodenext` is typed from
 * CommonJS declarations and an `import` consumer from ES module declarations. Returns problems.
 */
function checkConditionTypes(name, exportsField) {
  const problems = [];
  const walk = (value, where) => {
    if (!value || typeof value !== "object") return;
    const hasFormat = "import" in value || "require" in value;
    if (hasFormat) {
      if ("types" in value) {
        problems.push(
          `${name}: exports${where} has a top-level "types" next to "import"/"require"; give each condition its own "types"`
        );
      }
      for (const [condition, extension] of [
        ["import", ".d.ts"],
        ["require", ".d.cts"],
      ]) {
        const target = value[condition];
        const types = target && typeof target === "object" ? target.types : undefined;
        if (typeof types !== "string") {
          problems.push(
            `${name}: exports${where}.${condition} must be an object with a "types" entry ending in ${extension}`
          );
        } else if (!types.endsWith(extension)) {
          problems.push(`${name}: exports${where}.${condition}.types is ${types}; expected a ${extension} file`);
        }
        // `types` has to be listed first, TypeScript takes the first condition that matches.
        if (target && typeof target === "object" && Object.keys(target)[0] !== "types") {
          problems.push(`${name}: exports${where}.${condition}: "types" must come first`);
        }
      }
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith(".")) walk(child, `["${key}"]`);
    }
  };
  walk(exportsField, "");
  return problems;
}

/**
 * Follows every relative import in a declaration file and the files it reaches. Under `node16` /
 * `nodenext` an ES module needs `.js` and a CommonJS module `.cjs` on a relative import, and the
 * target must exist next to it (`.d.ts` for the former, `.d.cts` for the latter).
 */
function checkDeclarationGraph(name, cwd, entryFiles) {
  const problems = [];
  const seen = new Set();
  const queue = entryFiles.map((file) => join(cwd, file));
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const cjs = file.endsWith(".d.cts");
    const [importExtension, declarationExtension] = cjs ? [".cjs", ".d.cts"] : [".js", ".d.ts"];
    for (const { specifier } of relativeSpecifiers(file, readFileSync(file, "utf8"))) {
      const shown = toPosix(file.slice(cwd.length + 1));
      if (!specifier.endsWith(importExtension)) {
        problems.push(`${name}: ${shown} imports "${specifier}"; relative imports in a ${declarationExtension} file must end in ${importExtension}`);
        continue;
      }
      const target = join(dirname(file), `${specifier.slice(0, -importExtension.length)}${declarationExtension}`);
      if (!existsSync(target)) {
        problems.push(`${name}: ${shown} imports "${specifier}" but ${toPosix(target.slice(cwd.length + 1))} does not exist`);
      } else {
        queue.push(target);
      }
    }
  }
  return problems;
}

/** Subpaths of `exports` that `typesVersions` (read by `moduleResolution: "node"`) does not map. */
function unmappedSubpaths(pkg) {
  const subs = subpaths(pkg.exports).filter((subpath) => subpath !== ".");
  const mapped = pkg.typesVersions?.["*"] ?? {};
  return subs.filter((subpath) => !(subpath.slice(2) in mapped));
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

/** True when `file` is covered by a `files` entry (a file or a directory), as npm packs it. */
function isPublished(files, file) {
  const normalized = file.replace(/^\.\//, "");
  return files.some((entry) => {
    const published = entry.replace(/^\.\//, "").replace(/\/+$/, "");
    return normalized === published || normalized.startsWith(`${published}/`);
  });
}

/** Finds `<name>/package.json` the way Node would, walking up `node_modules` from `cwd`. */
function findDependencyManifest(cwd, name) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name, "package.json");
    if (existsSync(candidate)) return JSON.parse(readFileSync(candidate, "utf8"));
    if (dirname(dir) === dir) return undefined;
  }
}

/** True when a dependency ships no ES module build, so Node loads it as CommonJS. */
function isCommonJsOnly(manifest) {
  if (manifest.type === "module" || manifest.module) return false;
  return !targets(manifest.exports).some((file) => file.endsWith(".mjs"))
    && !JSON.stringify(manifest.exports ?? {}).includes('"import"');
}

/** Returns `{ specifier, names }` for every named import or re-export from a bare specifier. */
function* namedBareImports(source) {
  const pattern = /(?:import|export)\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[2];
    if (specifier.startsWith(".") || specifier.startsWith("node:")) continue;
    const names = match[1].split(",").map((part) => part.trim().split(/\s+as\s+/)[0]).filter(Boolean);
    yield { specifier, names };
  }
}

/**
 * Node (and loaders like Playwright's) only expose the names of a CommonJS dependency they can
 * detect statically, so `import { getPath } from "cjs-pkg"` can pass in plain Node and still fail
 * elsewhere ("Named export 'getPath' not found"). Flag every named import from a CommonJS-only
 * dependency in the built ES module files, those in dist's subfolders included (a subpath's bundle can sit in one:
 * `@autometa/http/undici` does); use a default import and destructure instead.
 */
function checkCommonJsNamedImports(pkg, cwd) {
  const problems = [];
  const distDir = join(cwd, "dist");
  if (pkg.type !== "module" || !existsSync(distDir)) return problems;
  const manifests = new Map();
  for (const file of readdirSync(distDir, { recursive: true }).map(String).sort()) {
    if (!file.endsWith(".js")) continue;
    for (const { specifier, names } of namedBareImports(readFileSync(join(distDir, file), "utf8"))) {
      const parts = specifier.split("/");
      const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
      if (!manifests.has(name)) manifests.set(name, findDependencyManifest(cwd, name));
      const manifest = manifests.get(name);
      if (manifest && isCommonJsOnly(manifest)) {
        problems.push(
          `${pkg.name}: dist/${toPosix(file)} imports { ${names.join(", ")} } from "${specifier}", which is CommonJS; use a default import and destructure it`
        );
      }
    }
  }
  return problems;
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

  failures.push(...checkConditionTypes(pkg.name, pkg.exports));
  const declarationEntries = [
    ...new Set(targets(pkg.exports).filter((file) => /\.d\.c?ts$/.test(file))),
  ];
  failures.push(...checkDeclarationGraph(pkg.name, cwd, declarationEntries));
  for (const subpath of unmappedSubpaths(pkg)) {
    failures.push(
      `${pkg.name}: subpath ${subpath} has no "typesVersions" entry, so "moduleResolution": "node" cannot find its types`
    );
  }

  // `typesVersions` is what `moduleResolution: "node"` consumers read. Its targets must be built and
  // must be inside what `files` publishes, or an installed package has no types for them (the
  // workspace hides this, because `src` exists locally).
  if (pkg.typesVersions && Array.isArray(pkg.files)) {
    const unpublished = targets(pkg.typesVersions).filter(
      (file) => !isPublished(pkg.files, file)
    );
    for (const file of unpublished) {
      failures.push(
        `${pkg.name}: typesVersions target ${file} is not published (files: ${pkg.files.join(", ")}); point it at the built declaration under dist`
      );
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

  failures.push(...checkCommonJsNamedImports(pkg, cwd));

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
