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
 * Resolve the host package to its absolute file path, from the project root. Playwright refuses a second
 * copy of `@playwright/test`, so the feature module must import the project's copy, and the project lists
 * it. The path is absolute because the generated module runs from the .feature file's location, which may
 * not see the project's `node_modules`.
 *
 * Only the host is looked up this way. The executor and the runner come in through this package's own
 * `runtime` module (D-119), which finds them from its own file, so the project does not list them.
 */
function resolveHost(packageName: string, fromDir: string): string {
  try {
    const require = createRequire(resolve(fromDir, "package.json"));
    const resolved = require.resolve(packageName);

    // The host ships an ES module beside its CommonJS entry: the generated module is an ES module, so use it.
    if (resolved.endsWith(".js") || resolved.endsWith("/index.js")) {
      const mjs = resolved.replace(/\.js$/, ".mjs");
      if (existsSync(mjs)) {
        return mjs;
      }
      const indexMjs = resolved.replace(/index\.js$/, "index.mjs");
      if (indexMjs !== mjs && existsSync(indexMjs)) {
        return indexMjs;
      }
    }

    return resolved;
  } catch {
    // The lookup failed: import the bare name, which resolves from the feature file as it does for a plain spec.
    return packageName;
  }
}

/**
 * `value` as a literal in generated JavaScript. JSON.stringify quotes it; `<` (so `</script>` cannot end a script
 * element) and the line separators U+2028 and U+2029 are escaped too. The literal reads as the same value.
 */
const toCodeLiteral = (value: string): string =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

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
  const playwrightPath = resolveHost("@playwright/test", projectRoot);
  const runtimeUrl = pathToFileURL(locateRuntime()).href;
  const featureFile = normalizeSlashes(isAbsolute(featurePath) ? featurePath : resolve(projectRoot, featurePath));

  return `
import { pathToFileURL } from "node:url";
import { test } from ${toCodeLiteral(playwrightPath)};
import { loadFeature, execute, coordinateRunnerFeature } from ${toCodeLiteral(runtimeUrl)};

const __entry = await loadFeature({
  feature: ${toCodeLiteral(featureFile)},
  source: ${toCodeLiteral(featureContent)},
  cwd: ${toCodeLiteral(normalizeSlashes(projectRoot))},
  load: (file) => import(pathToFileURL(file).href),
});

let runtimeConfig = __entry.config ?? { test: {}, globals: {} };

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

  // What the feature's nodes declare with \`playwright: [...]\`: the fixtures its scenarios ask Playwright for (D-192).
  execute({ plan, adapter, config: runtimeConfig, quarantine: __entry.quarantine, playwrightFixtures: __entry.environment.playwrightFixtures });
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
