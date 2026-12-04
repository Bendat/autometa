import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import type { ExecutorConfig } from "@autometa/config";
import { AM1006, type ProjectDiagnostic } from "@autometa/project";
import fg from "fast-glob";

/**
 * AM1006: transition warning for the project-root rule.
 *
 * Until now the CLI resolved the config's relative paths (roots, group roots, globs) against the
 * working folder. They now resolve against the config file's folder. When those differ and a path
 * names something that exists under the working folder, a run that used to find it there now looks
 * somewhere else, so the CLI says so, once per run.
 *
 * This is kept for one minor release after the rule changes, then deleted together with its tests
 * and its entry in the error-code docs.
 */

/** One config path whose location changed with the project-root rule. */
export interface RootShift {
  /** Where the entry sits in the config, for example `roots.features`. */
  readonly source: string;
  /** The entry as written in the config. */
  readonly entry: string;
  /** Where the entry pointed when paths resolved against the working folder. */
  readonly before: string;
  /** Where the entry points now, against the config's folder. */
  readonly after: string;
}

/** The part of an entry before its first glob segment, for example `features/**` gives `features`. */
const staticPart = (entry: string): string => {
  const segments = entry.replace(/\\/gu, "/").split("/");
  const kept: string[] = [];
  for (const segment of segments) {
    if (fg.isDynamicPattern(segment)) {
      break;
    }
    kept.push(segment);
  }
  return kept.join("/");
};

const collectEntries = (config: ExecutorConfig): ReadonlyArray<{ source: string; entry: string }> => {
  const found: Array<{ source: string; entry: string }> = [];
  for (const [key, entries] of Object.entries(
    config.roots as Record<string, readonly string[] | undefined>
  )) {
    for (const entry of entries ?? []) {
      found.push({ source: `roots.${key}`, entry });
    }
  }
  for (const entry of config.events ?? []) {
    found.push({ source: "events", entry });
  }
  for (const [group, groupConfig] of Object.entries(config.modules?.groups ?? {})) {
    found.push({ source: `modules.groups.${group}.root`, entry: groupConfig.root });
  }
  return found;
};

/**
 * Config paths that resolve to a different place against `projectRoot` than they did against
 * `cwd`, and that exist at the old place. Empty when the two folders are the same.
 */
export const findRootShifts = (
  config: ExecutorConfig,
  cwd: string,
  projectRoot: string
): readonly RootShift[] => {
  const from = resolve(cwd);
  const to = resolve(projectRoot);
  if (from === to) {
    return [];
  }

  const shifts: RootShift[] = [];
  for (const { source, entry } of collectEntries(config)) {
    const trimmed = entry.trim();
    if (!trimmed || isAbsolute(trimmed)) {
      continue;
    }
    const base = staticPart(trimmed);
    if (!base) {
      continue;
    }
    const before = resolve(from, base);
    const after = resolve(to, base);
    if (before !== after && existsSync(before)) {
      shifts.push({ source, entry: trimmed, before, after });
    }
  }
  return shifts;
};

/** The single AM1006 warning for a run, or `undefined` when no path moved. */
export const rootShiftDiagnostic = (
  shifts: readonly RootShift[],
  cwd: string,
  projectRoot: string,
  configPath: string
): ProjectDiagnostic | undefined => {
  const [first] = shifts;
  if (!first) {
    return undefined;
  }
  const others = shifts.length - 1;
  const more =
    others > 0 ? ` ${others} other path${others === 1 ? "" : "s"} changed the same way.` : "";
  return {
    code: AM1006,
    severity: "warning",
    configPath,
    message:
      `${first.source} entry "${first.entry}" now resolves against the config file's folder ` +
      `("${resolve(projectRoot)}"), not the working folder ("${resolve(cwd)}"): ` +
      `it was "${first.before}" and is now "${first.after}".${more} ` +
      "Run from the config's folder or move the path. This warning is temporary.",
  };
};
