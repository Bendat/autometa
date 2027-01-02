import { relative, resolve as resolvePath } from "node:path";

import type { Command } from "commander";
import { resolveSkipTag } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";
import {
  AM1204,
  AM1205,
  ProjectError,
  createTagMatcher,
  formatDiagnostic,
  loadProject,
  resolveLoadedProject,
  type ProjectDiagnostic,
  type ProjectModel,
} from "@autometa/project";

import { skippedWhole } from "../utils/skip-tag";
import { effectiveTags } from "../utils/tag-filter";
import {
  LISTING_SCHEMA,
  buildListing,
  buildMatrix,
  formatListingText,
  listDocument,
  skippedLine,
  type Listing,
  type MatrixGranularity,
} from "../listing/listing";
import { fromProjectDiagnostic } from "../report/diagnostics";
import { stoppedDocument, stoppedRoot } from "../report/document";
import { reportCommandError } from "../utils/report-command-error";
import { releaseVersion } from "../version";

export type ListFormat = "text" | "json" | "github-matrix";

export interface ListOptions {
  readonly cwd?: string;
  /** `-c`: an explicit config file, relative to `cwd`. */
  readonly configPath?: string;
  /** `-e`: the profile. */
  readonly environment?: string;
  /** `-g`: limit the listing to these groups. */
  readonly groups?: readonly string[];
  /** `-m`: limit the listing to these modules. */
  readonly modules?: readonly string[];
  /** `-t`: the tag expression; else `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter`. */
  readonly tags?: string;
  /** `--no-exclude`: count the scenarios `test.exclude` keeps out. Else `AUTOMETA_NO_EXCLUDE` in `env` decides. */
  readonly noExclude?: boolean;
  /** Include groups. With neither this nor `includeModules`, both are listed. */
  readonly includeGroups?: boolean;
  readonly includeModules?: boolean;
  /** Include the feature files, each with the scenarios it would run. */
  readonly includeFeatures?: boolean;
  /** Split the features into this many balanced shards (implies `includeFeatures`). */
  readonly shards?: number;
  readonly env?: NodeJS.ProcessEnv;
}

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

/** What `listProject` hands back: the listing, and what the command should say about it. */
export interface ListResult {
  readonly listing: Listing;
  /** The warnings the project's selection raised, left for the command to print (text, matrix: stderr) or to put in the document (JSON). */
  readonly warnings: readonly ProjectDiagnostic[];
  /** The project root, which locations in the warnings are relative to. */
  readonly root: string;
}

/**
 * Loads the project the way `autometa run` does and lists its groups and modules. `-g`, `-m` and
 * the tags narrow the listing with the same rules as a run; an unknown group or module is an error
 * (AM1201, AM1202, AM1203) and an invalid tag expression is AM1206, both exit code 2. Warnings are
 * returned, not printed.
 */
export async function listProject(options: ListOptions = {}): Promise<ListResult> {
  const cwd = resolvePath(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;
  const loaded = await loadProject({
    cwd,
    ...(nonEmpty(options.configPath) ? { config: options.configPath } : {}),
    ...(nonEmpty(options.environment) ? { profile: options.environment } : {}),
    ...(options.noExclude === true ? { noExclude: true } : {}),
    env,
    definitions: false,
    fingerprints: false,
  });

  // The precedence `autometa run` uses; AM1206 for an expression that does not parse.
  const { tags, exclude, explicit: explicitTags } = effectiveTags(loaded, options.tags, env);

  const model = resolveLoadedProject(loaded, {
    ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
    ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
    ...(tags !== undefined ? { tags } : {}),
  });

  const errors = model.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0) {
    throw new ProjectError(errors);
  }
  // An empty selection is a normal answer for a listing, so AM1204 and AM1205 stay quiet.
  const warnings = model.diagnostics.filter((warning) => warning.code !== AM1204 && warning.code !== AM1205);

  // The flags a job must repeat to reproduce this listing. Environment variables are not repeated:
  // the job has its own.
  const baseArgs: string[] = [];
  if (nonEmpty(options.configPath)) {
    baseArgs.push("-c", relative(cwd, resolvePath(cwd, options.configPath)).split("\\").join("/") || options.configPath);
  }
  if (nonEmpty(options.environment)) {
    baseArgs.push("-e", options.environment.trim());
  }
  if (explicitTags !== undefined) {
    baseArgs.push("-t", explicitTags);
  }
  if (options.noExclude === true) {
    baseArgs.push("--no-exclude");
  }

  const wantsAny =
    options.includeGroups === true || options.includeModules === true || options.includeFeatures === true;
  const wantsShards = options.shards !== undefined;
  // What `test.skipTag` skips is not work: it is left out of every count, matrix and shard, as `env check` leaves it out.
  const skipTag = resolveSkipTag((loaded.resolved as { test?: { skipTag?: string } }).test?.skipTag);
  const { runnable, skipped } = withoutSkipped(model, skipTag);

  const listing = buildListing(runnable, {
    include: {
      groups: wantsAny ? options.includeGroups === true : !wantsShards,
      modules: wantsAny ? options.includeModules === true : !wantsShards,
      features: options.includeFeatures === true || wantsShards,
    },
    shards: options.shards,
    exclude,
    ...(skipTag !== undefined && skipped > 0 ? { skipped: { skipTag, scenarios: skipped } } : {}),
    // `run` reads patterns typed on the command line relative to its working folder.
    featurePath: (uri) => relative(cwd, resolvePath(loaded.root, uri)).split("\\").join("/"),
    baseArgs,
  });
  return { listing, warnings, root: loaded.root };
}

/** The model with the selected scenarios `test.skipTag` skips marked as not to run, and how many those are. */
function withoutSkipped(model: ProjectModel, skipTag: string | undefined): { runnable: ProjectModel; skipped: number } {
  if (skipTag === undefined) {
    return { runnable: model, skipped: 0 };
  }
  const skips = createTagMatcher(skipTag);
  let skipped = 0;
  const features = model.features.map((feature) => ({
    ...feature,
    scenarios: feature.scenarios.map((scenario) => {
      if (!scenario.selected || !skippedWhole(scenario, skips)) {
        return scenario;
      }
      skipped += 1;
      return { ...scenario, selected: false };
    }),
  }));
  return { runnable: { ...model, features }, skipped };
}

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

const FORMATS: readonly ListFormat[] = ["text", "json", "github-matrix"];

export function registerListCommand(program: Command): Command {
  return program
    .command("list")
    .description("List the groups and modules of the project, as text or JSON for CI job matrices")
    .option("--groups", "List groups")
    .option("--modules", "List modules (submodules included)")
    .option("--json", "Print JSON (schema autometa.list/v1); same as --format json")
    .option("--format <format>", "text (default), json, or github-matrix (a matrix for GitHub Actions)")
    .option("--features", "List feature files, each with the scenarios it would run")
    .option("--shards <count>", "Split the feature files into this many shards of about the same number of scenarios")
    .option("--by <granularity>", "With --format github-matrix: one job per group (default), per top-level module, or per feature file; with other formats, feature lists the feature files")
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .option("-t, --tags <expression>", "Tag expression; groups and modules with no matching scenario are marked empty and left out of a matrix")
    .option("--no-exclude", "Count the scenarios test.exclude keeps out of a run (or set AUTOMETA_NO_EXCLUDE=1)")
    .option("-g, --group <group>", "Only list these groups. Repeatable.", collectRepeatedString, [] as string[])
    .option("-m, --module <module>", "Only list these modules. Repeatable.", collectRepeatedString, [] as string[])
    .action(
      async (flags: {
        groups?: boolean;
        modules?: boolean;
        features?: boolean;
        shards?: string;
        json?: boolean;
        format?: string;
        by?: string;
        config?: string;
        environment?: string;
        tags?: string;
        exclude?: boolean;
        group?: string[];
        module?: string[];
      }) => {
        try {
          const format = (flags.format ?? (flags.json ? "json" : "text")) as ListFormat;
          if (!FORMATS.includes(format)) {
            throw usageError(`Unknown --format "${flags.format}". Use one of: ${FORMATS.join(", ")}.`);
          }
          if (flags.json && flags.format !== undefined && flags.format !== "json") {
            throw usageError("--json cannot be combined with --format other than json.");
          }
          const shards = parseShards(flags.shards);
          // Asking for features or shards without saying how to split is asking for features.
          const by = (flags.by ?? (shards !== undefined || flags.features === true ? "feature" : "group")) as MatrixGranularity;
          if (by !== "group" && by !== "module" && by !== "feature") {
            throw usageError(`Unknown --by "${flags.by}". Use group, module or feature.`);
          }
          const matrix = format === "github-matrix";
          if (flags.by !== undefined && !matrix && by !== "feature") {
            throw usageError("--by group and --by module only apply to --format github-matrix; use --groups or --modules.");
          }
          if (shards !== undefined && flags.by !== undefined && by !== "feature") {
            throw usageError("--shards splits feature files, so it cannot be combined with --by group or --by module.");
          }

          // A matrix is built from one granularity, whatever --groups/--modules said.
          const features = by === "feature";
          const { listing, warnings, root } = await listProject({
            cwd: process.cwd(),
            ...(flags.config ? { configPath: flags.config } : {}),
            ...(flags.environment ? { environment: flags.environment } : {}),
            ...(flags.tags ? { tags: flags.tags } : {}),
            ...(flags.exclude === false ? { noExclude: true } : {}),
            ...(flags.group && flags.group.length > 0 ? { groups: flags.group } : {}),
            ...(flags.module && flags.module.length > 0 ? { modules: flags.module } : {}),
            includeGroups: matrix ? by === "group" : flags.groups === true,
            includeModules: matrix ? by === "module" : flags.modules === true,
            includeFeatures: features,
            ...(shards !== undefined ? { shards } : {}),
          });

          if (format === "json") {
            // The warnings are in the document, so stderr stays empty.
            const document = listDocument(listing, {
              version: releaseVersion(root),
              selection: { groups: flags.group ?? [], modules: flags.module ?? [] },
              diagnostics: warnings.map((warning) => fromProjectDiagnostic(warning, root)),
            });
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(document, null, 2));
            return;
          }
          for (const warning of warnings) {
            // eslint-disable-next-line no-console -- CLI warning, on stderr so stdout stays parseable
            console.warn(formatDiagnostic(warning));
          }
          if (matrix) {
            if (listing.skipped !== undefined) {
              // eslint-disable-next-line no-console -- on stderr, so stdout stays the matrix
              console.warn(skippedLine(listing.skipped));
            }
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(buildMatrix(listing, by)));
          } else {
            process.stdout.write(formatListingText(listing));
          }
        } catch (error) {
          // Under --json (or --format json), a config, selection or usage error is a document too: the head, with the error in `diagnostics`.
          const stopped = flags.json || flags.format === "json" ? stoppedDocument(LISTING_SCHEMA, releaseVersion(stoppedRoot(process.cwd(), flags.config)), error, stoppedRoot(process.cwd(), flags.config)) : undefined;
          if (stopped !== undefined) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(stopped, null, 2));
            process.exitCode = stopped.exitCode;
            return;
          }
          reportCommandError(error);
        }
      }
    );
}

/** `--shards N`: a positive whole number. */
function parseShards(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const count = /^\d+$/u.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw usageError(`Invalid --shards "${value}". Use a whole number of 1 or more, for example --shards 4.`);
  }
  return count;
}

/** An option value or combination `autometa list` cannot use. Exit code 2, like a config or selection error. */
export const AM1016 = "AM1016";

const usageError = (message: string): DiagnosticError => new DiagnosticError(AM1016, message, { exitCode: 2 });
