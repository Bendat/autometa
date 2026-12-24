import { resolve, isAbsolute, dirname, join } from "path";
import { existsSync } from "fs";
import { fileURLToPath } from "url";
import { CONFIG_ENV_VAR } from "@autometa/project";
import { createHash } from "crypto";

/**
 * Jest transformer options that can be passed via jest.config.js
 */
export interface JestTransformerOptions {
  /**
   * Path to the autometa config file, relative to Jest's rootDir or absolute. If not provided,
   * the AUTOMETA_CONFIG environment variable is used, then the config is searched for upward
   * from rootDir (autometa.config.{ts,mts,cts,js,mjs,cjs}, then autometa.<name>.config.<ext>).
   */
  readonly configPath?: string;
}

interface TransformOptions {
  readonly config: {
    readonly rootDir: string;
  };
  readonly transformerConfig?: JestTransformerOptions;
}

interface TransformResult {
  readonly code: string;
  readonly map?: unknown;
}

/**
 * `value` as a literal in generated JavaScript. JSON.stringify quotes it; `<` (so `</script>` cannot end a script
 * element) and the line separators U+2028 and U+2029 are escaped too. The literal reads as the same value.
 */
const toCodeLiteral = (value: string): string =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

/**
 * Jest transformer for .feature files.
 * Converts Gherkin feature files into Jest test suites.
 *
 * The generated module asks the project (the manifest `AUTOMETA_MANIFEST` names, or the config
 * resolved in the test's own process) which step files the feature can see, requires those through
 * Jest, and registers what they define. Nothing about the project is pasted into the module, so a
 * cached transform never goes stale when the step files change.
 */
export function process(
  sourceText: string,
  sourcePath: string,
  options: TransformOptions
): TransformResult {
  const featureFile = normalizeSlashes(
    isAbsolute(sourcePath) ? sourcePath : resolve(options.config.rootDir, sourcePath)
  );
  const configOption = options.transformerConfig?.configPath;
  const code = `
const { describe } = require('@jest/globals');
const { loadFeature, execute, coordinateRunnerFeature } = require(${toCodeLiteral(locateRuntime())});

const __entry = loadFeature({
  feature: ${toCodeLiteral(featureFile)},
  source: ${toCodeLiteral(sourceText)},
  cwd: ${toCodeLiteral(normalizeSlashes(options.config.rootDir))},
  config: ${configOption === undefined ? "undefined" : toCodeLiteral(configOption)},
  load: (file) => require(file),
});

describe(__entry.feature.name, () => {
  const { plan, adapter } = coordinateRunnerFeature({
    feature: __entry.feature,
    environment: __entry.environment,
    config: __entry.config,
    plan: __entry.plan
  });

  execute({ plan, adapter, config: __entry.config, quarantine: __entry.quarantine });
});
`;
  return { code };
}

/**
 * The module the generated code requires `loadFeature`, `execute` and `coordinateRunnerFeature` from:
 * `runtime` next to this file. An absolute path, so it resolves under pnpm's strict layout, where the
 * user's project does not list this package's own dependencies. The generated module requires nothing
 * else of Autometa's, so a project lists `@autometa/autometa`, this package and `jest`.
 */
function locateRuntime(): string {
  const here = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
  for (const name of ["runtime.cjs", "runtime.js", "runtime.ts"]) {
    const candidate = join(here, name);
    if (existsSync(candidate)) {
      return normalizeSlashes(candidate);
    }
  }
  throw new Error(`[autometa] Cannot find the transformer's runtime module next to "${here}".`);
}

function normalizeSlashes(pathname: string): string {
  return pathname.replace(/\\/gu, "/");
}

/**
 * Environment variables that change the generated test code (tag filter override, the exclusion and dry run).
 * They are part of the cache key so Jest does not reuse output generated under different values.
 */
const CACHE_KEY_ENV_VARS = [
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_NO_EXCLUDE",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_ENVIRONMENT",
  CONFIG_ENV_VAR,
] as const;

/**
 * Jest cache key. Mirrors Jest's default inputs and adds the Autometa runtime environment overrides.
 * Note: this module defines its own `process` export, so the global is reached via globalThis.
 */
export function getCacheKey(
  sourceText: string,
  sourcePath: string,
  options: {
    readonly configString?: string;
    readonly config?: { readonly rootDir?: string };
    readonly transformerConfig?: JestTransformerOptions;
  }
): string {
  const env = globalThis.process.env;
  const hash = createHash("sha1");
  hash.update("autometa-jest-transformer");
  for (const part of [
    sourceText,
    sourcePath,
    options.configString ?? options.config?.rootDir ?? "",
    ...CACHE_KEY_ENV_VARS.map((name) => `${name}=${env[name] ?? ""}`),
  ]) {
    hash.update("\0");
    hash.update(part);
  }
  return hash.digest("hex");
}

/**
 * Default export for Jest transformer compatibility.
 * Jest expects the transformer to have a `process` method.
 */
export default {
  process,
  getCacheKey,
};
