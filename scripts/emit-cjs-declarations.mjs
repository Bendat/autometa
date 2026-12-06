#!/usr/bin/env node
/**
 * Gives a package's `dist` the declaration files Node's module resolution expects, from the
 * `.d.ts` files `tsc` wrote (run it from the package directory, after `tsc --build`):
 *
 * - every `dist/**\/*.d.ts` gets a `.d.cts` twin, the declarations for the CommonJS build
 *   (`dist/*.cjs`). Its relative specifiers end in `.cjs`, so under `moduleResolution: node16` /
 *   `nodenext` a `require()` of the package stays inside CommonJS declarations;
 * - the relative specifiers of the `.d.ts` files get an explicit `.js` extension, which
 *   `node16` / `nodenext` require when an ES module imports a file (`./timeouts` -> `./timeouts.js`;
 *   a directory `./runtime` -> `./runtime/index.js`). `node` and `bundler` resolution accept either form.
 *
 * Packages are `"type": "module"`, so `.d.ts` declares the ESM build and `.d.cts` the CommonJS build.
 * The script is idempotent, so a `tsc --build` that found nothing to emit can be followed by it again.
 *
 * Usage: node ../../scripts/emit-cjs-declarations.mjs [distDir]   (default: ./dist)
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { relativeSpecifiers, resolveRelative, rewriteSpecifiers, toPosix } from "./declaration-specifiers.mjs";

const distDir = resolve(process.argv[2] ?? "dist");

function declarationFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...declarationFiles(path));
    else if (entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

// Paths in messages are relative to the package and use forward slashes on every platform.
const shown = (file) => toPosix(relative(process.cwd(), file));
const problems = [];
let emitted = 0;

for (const file of declarationFiles(distDir)) {
  const text = readFileSync(file, "utf8");
  const targets = new Map();
  for (const { specifier } of relativeSpecifiers(file, text)) {
    const resolved = resolveRelative(file, specifier);
    if (resolved === undefined) {
      problems.push(`${shown(file)}: cannot resolve "${specifier}" to a .d.ts file in dist`);
    } else {
      targets.set(specifier, resolved);
    }
  }

  const withExtension = (extension) => (specifier) => {
    const resolved = targets.get(specifier);
    return resolved === undefined ? undefined : `${resolved}${extension}`;
  };

  const esm = rewriteSpecifiers(file, text, withExtension(".js"));
  if (esm !== text) writeFileSync(file, esm);
  writeFileSync(file.replace(/\.d\.ts$/, ".d.cts"), rewriteSpecifiers(file, text, withExtension(".cjs")));
  emitted += 1;
}

if (problems.length > 0) {
  console.error(`emit-cjs-declarations: ${problems.length} unresolved import(s)\n${problems.map((p) => `- ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`emit-cjs-declarations: ${emitted} .d.cts file(s) in ${shown(distDir)}`);
