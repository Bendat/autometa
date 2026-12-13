import { resolve } from "node:path";

import type { ReportAccent } from "@autometa/config";

export interface ReportAccentOptions {
  /** Where the config search starts, and what `config` is relative to. Default: the working folder. */
  readonly cwd?: string | undefined;
  /** An explicit config file (`-c`). Else `AUTOMETA_CONFIG`, else the upward search from `cwd`. */
  readonly config?: string | undefined;
  /** The profile (`-e`). Else `AUTOMETA_ENVIRONMENT`, else the config's selector, else `default`. */
  readonly environment?: string | undefined;
  /** The process environment the config lookups read. Default: `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
}

/** What the project's config says about the report. */
export interface ReportSettings {
  /** `reporting.report.accent`, when the config sets one. */
  readonly accent?: ReportAccent | undefined;
  /**
   * `reporting.report.panels`: panel modules, as absolute paths. A relative entry in the config is relative
   * to the config's folder (the project root), not to the working folder.
   */
  readonly panels: readonly string[];
}

/**
 * What the project's config sets for the report, `reporting.report`, under the profile that applies: the
 * accent and the panel modules. Nothing is set when no config is given and none is found. A config that is
 * named and missing, that fails to load, or that holds an unknown accent stops with the config's own error
 * (AM1001, AM1002, or the validation error that lists the accents).
 *
 * `@autometa/project` is loaded only here, so a build that is given everything it needs never loads it.
 */
export async function readReportSettings(
  options: ReportAccentOptions = {}
): Promise<ReportSettings> {
  const { findConfig, loadProject } = await import("@autometa/project");
  const env = options.env ?? process.env;
  const found = findConfig({
    cwd: options.cwd,
    configPath: options.config,
    env,
  });
  if (found === undefined) {
    return { panels: [] };
  }
  const loaded = await loadProject({
    cwd: options.cwd,
    config: found.path,
    profile: options.environment,
    env,
    definitions: false,
    features: false,
    fingerprints: false,
  });
  const report = loaded.resolved.reporting?.report;
  return {
    accent: report?.accent,
    panels: (report?.panels ?? []).map((panel) => resolve(loaded.root, panel)),
  };
}

/**
 * The accent the project's config sets, `reporting.report.accent`, under the profile that applies.
 * `undefined` when the config does not set one, and when no config is given and none is found. See
 * `readReportSettings` for the errors.
 */
export async function readReportAccent(
  options: ReportAccentOptions = {}
): Promise<ReportAccent | undefined> {
  return (await readReportSettings(options)).accent;
}
