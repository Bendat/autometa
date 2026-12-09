import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve as resolvePath } from "node:path";

import { registerSecrets } from "@autometa/env";
import { AutomationError } from "@autometa/errors";
import type { RunnerStepsSurface, GlobalWorld } from "@autometa/runner";
import {
  NdjsonFileSink,
  detectMeta,
  startMessagesFormatter,
  type DefinitionCatalogue,
  type FeatureFailure,
  type HookEntry,
  type StepDefinitionEntry,
} from "@autometa/messages";

/** The diagnostic code for a `--format` value that is not valid or not supported. */
export const AM1012 = "AM1012";

/** The diagnostic code for a warning about the Messages output of a run. */
export const AM3104 = "AM3104";

/** Where `--format messages` writes when no path is given. */
export const DEFAULT_MESSAGES_PATH = "reports/run.ndjson";

/** Exit code for a usage error, as for an invalid tag expression. */
const USAGE_ERROR_EXIT_CODE = 2;

/** Thrown for an invalid `--format` value. It carries `AM1012` and exit code 2. */
export class FormatOptionError extends AutomationError {
  readonly code = AM1012;
  readonly exitCode = USAGE_ERROR_EXIT_CODE;

  constructor(detail: string) {
    super(`${AM1012} error: ${detail}`);
    this.name = "FormatOptionError";
  }
}

/** A parsed `--format messages[:path]`. */
export interface MessagesFormatSpec {
  readonly format: "messages";
  /** The path as typed, relative to the working folder, or the default. */
  readonly path: string;
}

const SUPPORTED = "messages";

/**
 * Parses the values of `--format`. Each is `name` or `name:path`; the path starts after the first
 * colon, so a Windows path such as `C:\runs\run.ndjson` keeps its drive. Only `messages` is
 * supported; asking for it twice is an error because two writers would race for one stream.
 */
export function parseFormatSpecs(values: readonly string[]): readonly MessagesFormatSpec[] {
  const specs: MessagesFormatSpec[] = [];
  for (const value of values) {
    const separator = value.indexOf(":");
    const name = (separator === -1 ? value : value.slice(0, separator)).trim();
    const path = separator === -1 ? undefined : value.slice(separator + 1).trim();
    if (name !== SUPPORTED) {
      throw new FormatOptionError(
        `Unsupported format "${name}" (from --format ${value}). The only supported format is "${SUPPORTED}", ` +
          `for example --format ${SUPPORTED}:${DEFAULT_MESSAGES_PATH}.`
      );
    }
    if (path !== undefined && path.length === 0) {
      throw new FormatOptionError(
        `The format "${SUPPORTED}" has an empty path (from --format ${value}). Give a file, ` +
          `for example --format ${SUPPORTED}:${DEFAULT_MESSAGES_PATH}, or leave out the colon to use ${DEFAULT_MESSAGES_PATH}.`
      );
    }
    if (specs.length > 0) {
      throw new FormatOptionError(
        `The format "${SUPPORTED}" is given more than once. Pass --format ${SUPPORTED}:<path> a single time.`
      );
    }
    specs.push({ format: SUPPORTED, path: path ?? DEFAULT_MESSAGES_PATH });
  }
  return specs;
}

/** Prints a warning about the Messages output. Warnings never change the exit code. */
export function warnMessagesOutput(message: string): void {
  // eslint-disable-next-line no-console -- CLI warning
  console.warn(`${AM3104} warning: ${message}`);
}

const SECRET_NAME_PARTS = ["SECRET", "TOKEN", "PASSWORD", "PASSWD", "API_KEY", "APIKEY", "PRIVATE_KEY", "CREDENTIAL"];

/** Values an environment flag or setting takes; masking them would corrupt the whole stream. */
const FLAG_WORDS = new Set(["true", "false", "yes", "no", "on", "off", "null", "undefined", "none"]);

/** The shortest environment value treated as a secret. Shorter values are settings, not tokens. */
export const MIN_ENV_SECRET_LENGTH = 8;

function looksLikeSetting(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < MIN_ENV_SECRET_LENGTH) {
    return true;
  }
  if (FLAG_WORDS.has(trimmed.toLowerCase())) {
    return true;
  }
  // A plain number such as a time-to-live or a port.
  return Number.isFinite(Number(trimmed));
}

/**
 * The environment variables that look like secrets, by name: `{ SERVICE_TOKEN: "..." }`. A name counts when it contains
 * one of the parts above. The value is skipped when it is shorter than eight characters, a boolean word or a plain
 * number: `TOKEN_TTL=3600` or `API_KEY_ROTATION=true` are settings, and masking "3600" or "true" would corrupt every
 * line that contains them.
 */
export function secretsFromEnvironment(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const secrets: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || looksLikeSetting(value)) {
      continue;
    }
    const upper = name.toUpperCase();
    if (SECRET_NAME_PARTS.some((part) => upper.includes(part))) {
      secrets[name] = value;
    }
  }
  return secrets;
}

/** Where a definition is written, or nothing when the file lies outside the project. */
function projectLocation(
  source: { readonly file?: string; readonly line?: number } | undefined,
  toProjectPath: (file: string) => string
): { uri?: string; line?: number } {
  if (source?.file === undefined) {
    return {};
  }
  // Look at one separator at a time, whatever the platform wrote (`..\\..\\dist\\index.cjs`).
  const uri = toProjectPath(source.file).split("\\").join("/");
  // A definition recorded inside a dependency (for example Autometa's own bundle) says nothing
  // about the project's code, so it is left out rather than pointing at the wrong file. A path
  // that is still absolute (another drive on Windows) is outside the project too.
  if (uri === ".." || uri.startsWith("../") || uri.startsWith("/") || /^[A-Za-z]:/u.test(uri)) {
    return {};
  }
  return { uri, ...(source.line !== undefined ? { line: source.line } : {}) };
}

/**
 * What the project registered, from the plans of every steps environment, written relative to the
 * project root. Ids are unique, so a definition in two plans is listed once. `ids` maps each definition
 * to the id the project model gives it (the executor reports that id, not the builder's counter); a
 * definition it does not know keeps the builder's. A source reference outside the project root is left out.
 */
export function buildCatalogue(
  environments: readonly RunnerStepsSurface<GlobalWorld>[],
  toProjectPath: (file: string) => string,
  ids: ReadonlyMap<object, string> = new Map()
): DefinitionCatalogue {
  const steps = new Map<string, StepDefinitionEntry>();
  const hooks = new Map<string, HookEntry>();
  for (const environment of environments) {
    const plan = environment.getPlan();
    for (const step of plan.stepsById.values()) {
      const id = ids.get(step) ?? step.id;
      if (steps.has(id)) {
        continue;
      }
      steps.set(id, {
        id,
        expression: step.expression,
        ...projectLocation(step.source, toProjectPath),
      });
    }
    for (const hook of plan.hooksById.values()) {
      const id = ids.get(hook) ?? hook.id;
      if (hooks.has(id)) {
        continue;
      }
      hooks.set(id, {
        id,
        kind: hook.type,
        ...(hook.description !== undefined ? { name: hook.description } : {}),
        ...projectLocation(hook.source, toProjectPath),
      });
    }
  }
  return { steps: [...steps.values()], hooks: [...hooks.values()] };
}

function implementationVersion(): string {
  const require = createRequire(import.meta.url);
  // The bundle sits in dist/, the sources in src/utils/: look in both places.
  for (const candidate of ["../package.json", "../../package.json"]) {
    try {
      const { version } = require(candidate) as { version?: string };
      if (typeof version === "string") {
        return version;
      }
    } catch {
      // Try the next place.
    }
  }
  return "0.0.0";
}

export interface MessagesOutputOptions {
  readonly spec: MessagesFormatSpec;
  /** Paths typed on the command line are relative to this folder. */
  readonly cwd: string;
  /** Feature files and definitions are named relative to this folder. */
  readonly projectRoot: string;
  /** The feature files of the run, as paths relative to the project root. */
  readonly features: readonly string[];
  readonly catalogue: DefinitionCatalogue;
  /** Features that failed before their scenarios ran (D-63): each is written as a failed test-run hook. */
  readonly featureFailures?: readonly FeatureFailure[];
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface MessagesOutput {
  /** The file being written. */
  readonly path: string;
  /** Writes `testRunFinished` and closes the file. Never throws; a failure is a warning. */
  finish(result: { readonly success: boolean }): void;
}

/**
 * Starts writing `run.ndjson`. Returns `undefined` after a warning when the file cannot be opened,
 * so a broken output path does not stop the tests.
 */
export function startMessagesOutput(options: MessagesOutputOptions): MessagesOutput | undefined {
  const path = resolvePath(options.cwd, options.spec.path);
  try {
    // The stream masks with the env module's redactor, which already holds every `.secret()` value an env read. Variables
    // whose names look like secrets join it here as the fallback (D-55 item 5), so the stream has one redactor, one mask.
    registerSecrets(secretsFromEnvironment(options.env ?? process.env));
    const formatter = startMessagesFormatter({
      sink: new NdjsonFileSink(path),
      meta: detectMeta(implementationVersion()),
      features: options.features,
      catalogue: options.catalogue,
      ...(options.featureFailures ? { featureFailures: options.featureFailures } : {}),
      readSource: (uri) => {
        try {
          return readFileSync(resolvePath(options.projectRoot, uri), "utf8");
        } catch {
          return undefined;
        }
      },
      onWarning: warnMessagesOutput,
    });
    return {
      path,
      finish(result) {
        try {
          formatter.finish(result);
        } catch (error) {
          warnMessagesOutput(
            `Could not finish "${path}": ${error instanceof Error ? error.message : String(error)}. ` +
              `The file may be missing its last messages.`
          );
        }
      },
    };
  } catch (error) {
    warnMessagesOutput(
      `Could not write "${path}": ${error instanceof Error ? error.message : String(error)}. ` +
        `The run continues without a messages file.`
    );
    return undefined;
  }
}
