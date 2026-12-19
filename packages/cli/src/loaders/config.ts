import { Config } from "@autometa/config";
import type { ResolvedConfig } from "@autometa/config";
import { configLoadFailure, requireConfig } from "@autometa/project";

import { ModuleCacheLinkError } from "../compiler/module-cache-link";
import { loadModule, type ModuleLoadOptions } from "./module-loader";

export interface LoadedExecutorConfig {
  readonly filePath: string;
  readonly config: Config;
  readonly resolved: ResolvedConfig;
  /** The `test.exclude` this run set aside (`--no-exclude` or `AUTOMETA_NO_EXCLUDE`), so the run can say so. */
  readonly dropped?: string;
}

export interface LoadExecutorConfigOptions {
  readonly configPath?: string;
  readonly cacheDir?: string;
  readonly external?: readonly string[];
  readonly modules?: readonly string[];
  readonly groups?: readonly string[];
  readonly environment?: string;
  /**
   * Tag expression from `autometa run --tags`. Passed to `Config.resolve()` so it overrides
   * `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `test.tagFilter`.
   */
  readonly tags?: string;
  /** `autometa run --no-exclude`: leave `test.exclude` out. Else `AUTOMETA_NO_EXCLUDE` decides. */
  readonly noExclude?: boolean;
}

export async function loadExecutorConfig(
  cwd: string,
  options: LoadExecutorConfigOptions = {}
): Promise<LoadedExecutorConfig> {
  // Shared discovery: the config option, then AUTOMETA_CONFIG, then an upward search from cwd.
  // A missing config is a ProjectError (AM1001, exit code 2).
  const { path: configPath, dir: configDir } = requireConfig({
    cwd,
    configPath: options.configPath,
  });
  // The config is bundled from its own folder (the project root), not from wherever the CLI ran.
  // A config that throws while loading is AM1002 (exit code 3). A schema failure raised by
  // defineConfig keeps its own report: see isConfigValidationError.
  let module: Record<string, unknown>;
  try {
    module = await loadModule(configPath, createModuleLoadOptions(configDir, options));
  } catch (error) {
    // A cache folder that cannot reach the project's packages is not the config's fault: it keeps its own code.
    throw error instanceof ModuleCacheLinkError ? error : configLoadFailure(configPath, error);
  }
  const config = extractConfig(module);

  if (!config) {
    throw new Error(
      `Failed to load Autometa config from "${configPath}". ` +
        "Ensure the module exports a Config instance (e.g. export default defineConfig({...}))."
    );
  }

  const resolveOptions = {
    // `modules.discover` is read relative to the config's folder.
    baseDir: configDir,
    ...(options.environment && options.environment.trim().length > 0
      ? { environment: options.environment }
      : {}),
    ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
    ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
    ...(options.tags && options.tags.trim().length > 0 ? { tags: options.tags } : {}),
  };

  const resolved = config.resolve({
    ...resolveOptions,
    ...(options.noExclude === true ? { noExclude: true } : {}),
  });

  // An exclusion the run set aside: it is in the config under this profile and not in what resolved.
  const dropped =
    resolved.config.test?.exclude === undefined
      ? config.resolve({ ...resolveOptions, noExclude: false }).config.test?.exclude
      : undefined;

  return {
    filePath: configPath,
    config,
    resolved,
    ...(dropped !== undefined ? { dropped } : {}),
  };
}

function createModuleLoadOptions(
  cwd: string,
  options: LoadExecutorConfigOptions
): ModuleLoadOptions {
  return {
    cwd,
    ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
    ...(options.external ? { external: options.external } : {}),
  };
}

function extractConfig(exports: Record<string, unknown>): Config | undefined {
  const candidates: unknown[] = [];

  if (exports.default !== undefined) {
    candidates.push(exports.default);
  }

  for (const value of Object.values(exports)) {
    candidates.push(value);
  }

  for (const candidate of candidates) {
    const config = asConfig(candidate);
    if (config) {
      return config;
    }
  }

  return undefined;
}

function asConfig(value: unknown): Config | undefined {
  if (!value || (typeof value !== "object" && typeof value !== "function")) {
    return undefined;
  }

  if (value instanceof Config) {
    return value;
  }

  const maybeConfig = value as { resolve?: unknown; current?: unknown };
  if (typeof maybeConfig.resolve === "function" && typeof maybeConfig.current === "function") {
    return maybeConfig as Config;
  }

  const maybeDefault = (value as { readonly default?: unknown }).default;
  if (maybeDefault && maybeDefault !== value) {
    return asConfig(maybeDefault);
  }

  return undefined;
}
