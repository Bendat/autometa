/**
 * Bridge Code Generator for Playwright.
 *
 * Generates JavaScript/TypeScript code that transforms a Gherkin feature file
 * into a Playwright test suite using `test.describe` and `test()`.
 *
 * This is heavily based on the vitest-plugins transform but adapted for
 * Playwright's test runner and Node.js module loader hooks.
 */

import { dirname, isAbsolute, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Resolve a package to its absolute file path.
 * This is needed because the generated code runs from the .feature file's location
 * which may not have access to node_modules.
 */
function resolvePackage(packageName: string, fromDir: string): string {
  try {
    const require = createRequire(resolve(fromDir, "package.json"));
    const resolved = require.resolve(packageName);
    
    // Check if we need to use ESM version
    // If the resolved path ends with .js, check if there's an .mjs version
    if (resolved.endsWith(".js") || resolved.endsWith("/index.js")) {
      const mjs = resolved.replace(/\.js$/, ".mjs");
      if (existsSync(mjs)) {
        return mjs;
      }
      // Also check for index.mjs in the same directory
      const indexMjs = resolved.replace(/index\.js$/, "index.mjs");
      if (indexMjs !== mjs && existsSync(indexMjs)) {
        return indexMjs;
      }
    }
    
    return resolved;
  } catch {
    // Fallback to bare specifier if resolution fails
    return packageName;
  }
}

/**
 * Generate Playwright bridge code for a .feature file.
 *
 * The generated module asks the project (the manifest `AUTOMETA_MANIFEST` names, or the config
 * resolved from the folder Playwright runs in) which step files the feature can see, imports those
 * through Playwright's own module loading, and registers the feature with `test.describe`. Nothing
 * about the project is written into the module.
 *
 * @param featurePath - Absolute path to the .feature file
 * @param featureContent - Raw content of the .feature file
 * @param runtimeProjectRoot - The folder packages are resolved from and the config search starts in (usually process.cwd())
 * @returns Generated ESM module code
 */
export function generateBridgeCode(
  featurePath: string,
  featureContent: string,
  runtimeProjectRoot?: string
): string {
  const projectRoot = runtimeProjectRoot ?? findProjectRoot(dirname(featurePath));
  const playwrightPath = resolvePackage("@playwright/test", projectRoot);
  const executorPath = resolvePackage("@autometa/playwright-executor", projectRoot);
  const runnerPath = resolvePackage("@autometa/runner", projectRoot);
  const runtimeUrl = pathToFileURL(locateRuntime()).href;
  const featureFile = normalizeSlashes(isAbsolute(featurePath) ? featurePath : resolve(projectRoot, featurePath));

  return `
import { pathToFileURL } from "node:url";
import { test } from ${JSON.stringify(playwrightPath)};
import { execute } from ${JSON.stringify(executorPath)};
import { coordinateRunnerFeature } from ${JSON.stringify(runnerPath)};
import { loadFeature } from ${JSON.stringify(runtimeUrl)};

const __entry = await loadFeature({
  feature: ${JSON.stringify(featureFile)},
  source: ${JSON.stringify(featureContent)},
  cwd: ${JSON.stringify(normalizeSlashes(projectRoot))},
  load: (file) => import(pathToFileURL(file).href),
});

let runtimeConfig = __entry.config ?? { test: {}, shim: {}, globals: {} };

// Runtime tag filter override (same precedence as @autometa/config: AUTOMETA_TAGS, then CUCUMBER_FILTER_TAGS).
const __autometaTagOverride = (process.env.AUTOMETA_TAGS || process.env.CUCUMBER_FILTER_TAGS || '').trim();
if (__autometaTagOverride) {
  runtimeConfig = { ...runtimeConfig, test: { ...(runtimeConfig.test ?? {}), tagFilter: __autometaTagOverride } };
}

test.describe(__entry.feature.name, () => {
  const { plan, adapter } = coordinateRunnerFeature({
    feature: __entry.feature,
    environment: __entry.environment,
    config: runtimeConfig,
    plan: __entry.plan
  });

  execute({ plan, adapter, config: runtimeConfig });
});
`;
}

/**
 * The module the generated code imports `loadFeature` from: `runtime` next to this file, as an
 * absolute path so it resolves wherever the feature file is.
 */
function locateRuntime(): string {
  const here = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
  for (const name of ["runtime.js", "runtime.mjs", "runtime.ts"]) {
    const candidate = join(here, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`[autometa] Cannot find the loader's runtime module next to "${here}".`);
}

/**
 * Find the project root by looking for package.json
 */
function findProjectRoot(startDir: string): string {
  let dir = startDir;
  while (dir !== "/") {
    if (existsSync(resolve(dir, "package.json"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return startDir;
}

function normalizeSlashes(pathname: string): string {
  return pathname.replace(/\\/gu, "/");
}
