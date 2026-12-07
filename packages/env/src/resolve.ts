import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseDotenv } from "./dotenv";
import { EnvError, ParseFailure } from "./errors";
import type { SchemaValue } from "./schema";
import { readVar } from "./vars";

/** Where a value came from: `file:.env:12`, `process`, `cli`, or `default`. */
export type EnvSource = string;

/** The files read, lowest priority first. `{environment}` is the profile's name. */
export const DEFAULT_ENV_FILES: readonly string[] = [".env", ".env.{environment}", ".env.local", ".env.{environment}.local"];

export interface EnvSourceOptions {
  /** The folder the files are in: the project root. */
  readonly root: string;
  /** The profile (`-e`): `default` when none was chosen, and then no `{environment}` file is read. */
  readonly environment: string;
  /** The variables of the process. Defaults to `process.env`. They beat every file. */
  readonly processEnv?: Readonly<Record<string, string | undefined>>;
  /** `--env KEY=VALUE`: beats everything. */
  readonly overrides?: Readonly<Record<string, string>>;
  /** Files to read, lowest priority first. Defaults to {@link DEFAULT_ENV_FILES}. */
  readonly files?: readonly string[];
  /** Skip the `.local` files, as in CI. Defaults to `CI` being `true` or `1` in the process environment. */
  readonly ci?: boolean;
  /** Reads a file's text, or `undefined` when there is none. Defaults to the file system. */
  readonly readFile?: (path: string) => string | undefined;
}

/** What every layer gave, by key, with where each value came from. Built once, then each node picks its keys. */
export interface EnvPool {
  readonly values: ReadonlyMap<string, { readonly value: string; readonly source: EnvSource }>;
  /** The files that were read, in order. */
  readonly files: readonly string[];
  /** One-line notices for the person running (a `.local` file skipped in CI, a profile name that cannot name a file). */
  readonly notices: readonly string[];
  readonly environment: string;
}

const isSafeName = (name: string): boolean =>
  name !== "" && [...name].every((char) => (char >= "A" && char <= "Z") || (char >= "a" && char <= "z") || (char >= "0" && char <= "9") || char === "_" || char === "-" || char === ".") && !name.includes("..");

/**
 * Reads the layers, lowest priority first: `.env`, `.env.{environment}`, `.env.local`, `.env.{environment}.local`,
 * the process environment, then `--env`. A blank value counts as not set, so it never hides a lower layer.
 */
export const loadEnvPool = (options: EnvSourceOptions): EnvPool => {
  const processEnv = options.processEnv ?? process.env;
  const read = options.readFile ?? ((path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined));
  const ci = options.ci ?? ["true", "1"].includes((processEnv["CI"] ?? "").trim().toLowerCase());
  const values = new Map<string, { value: string; source: EnvSource }>();
  const notices: string[] = [];
  const files: string[] = [];
  const usable = options.environment !== "default" && isSafeName(options.environment);
  if (options.environment !== "default" && !usable) {
    notices.push(`The profile name "${options.environment}" cannot be part of a file name, so its .env files were not read.`);
  }
  const lookup = (name: string): string | undefined => values.get(name)?.value ?? processEnv[name];
  for (const template of options.files ?? DEFAULT_ENV_FILES) {
    const named = template.includes("{environment}");
    if (named && !usable) {
      continue;
    }
    const name = template.split("{environment}").join(options.environment);
    if (ci && name.endsWith(".local")) {
      notices.push(`Skipped ${name}: CI is set, so local override files are not read.`);
      continue;
    }
    const text = read(join(options.root, name));
    if (text === undefined) {
      continue;
    }
    files.push(name);
    for (const entry of parseDotenv(text, lookup)) {
      if (entry.value.trim() !== "") {
        values.set(entry.key, { value: entry.value, source: `file:${name}:${entry.line}` });
      }
    }
  }
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined && value.trim() !== "") {
      values.set(key, { value, source: "process" });
    }
  }
  for (const [key, value] of Object.entries(options.overrides ?? {})) {
    if (value.trim() !== "") {
      values.set(key, { value, source: "cli" });
    }
  }
  return { values, files, notices, environment: options.environment };
};

/** One node's env: the parsed values (only the keys that have one), where each came from, and what is wrong. */
export interface ResolvedNodeEnv {
  readonly values: Readonly<Record<string, unknown>>;
  readonly sources: Readonly<Record<string, EnvSource>>;
  /** Required keys that no layer sets and that have no default. */
  readonly missing: readonly string[];
  /** Values that do not parse, or fail a `narrow` check: the key and what was wrong, never a secret's value. */
  readonly invalid: readonly { readonly key: string; readonly message: string }[];
  /** The text of each secret key that has a value, for the redactor. */
  readonly secrets: Readonly<Record<string, string>>;
}

const parseValue = (key: string, raw: string, source: EnvSource, state: NonNullable<ReturnType<typeof readVar>>): { ok: true; value: unknown } | { ok: false; message: string } => {
  try {
    const value = state.parse(raw);
    const failed = state.guards.findIndex((guard) => !guard(value));
    return failed === -1 ? { ok: true, value } : { ok: false, message: `${key}: the value from ${source} does not satisfy the narrowing check of this node` };
  } catch (error) {
    if (!(error instanceof ParseFailure)) {
      throw error;
    }
    const got = state.secret ? `a value of ${raw.length} characters` : JSON.stringify(raw);
    return { ok: false, message: `${key}: ${error.message}, got ${got} (from ${source})` };
  }
};

/** Parses and checks the keys of one node's schema against the pool. Never throws for a bad value: it reports it. */
export const resolveNodeEnv = (schema: SchemaValue, pool: EnvPool): ResolvedNodeEnv => {
  const values: Record<string, unknown> = {};
  const sources: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  const missing: string[] = [];
  const invalid: { key: string; message: string }[] = [];
  for (const [key, variable] of Object.entries(schema.shape)) {
    const state = readVar(variable);
    if (state === undefined) {
      continue;
    }
    const found = pool.values.get(key);
    let raw = found?.value;
    let source = found?.source ?? "default";
    if (raw === undefined && state.hasDefault && typeof state.defaultValue !== "string") {
      values[key] = state.defaultValue;
      sources[key] = "default";
      continue;
    }
    if (raw === undefined && state.hasDefault) {
      raw = state.defaultValue as string;
      source = "default";
    }
    if (raw === undefined) {
      if (!state.optional) {
        missing.push(key);
      }
      continue;
    }
    const parsed = parseValue(key, raw, source, state);
    if (parsed.ok) {
      values[key] = parsed.value;
      sources[key] = source;
      if (state.secret) {
        secrets[key] = raw;
      }
    } else {
      invalid.push({ key, message: parsed.message });
    }
  }
  return { values, sources, missing, invalid, secrets };
};

/** The aggregated report of a node whose env is wrong: every missing key and every bad value, in one message (AM2523). */
export const envProblem = (node: string, resolved: ResolvedNodeEnv, pool: Pick<EnvPool, "environment" | "files">): EnvError => {
  const tried = [...pool.files, "the process environment"].join(", ");
  const lines = [
    ...(resolved.missing.length > 0
      ? [`  missing: ${resolved.missing.join(", ")} (no value in ${tried}, and no default)`]
      : []),
    ...resolved.invalid.map((problem) => `  invalid: ${problem.message}`),
  ];
  return new EnvError("AM2523", `The env of "${node}" could not be resolved for the profile "${pool.environment}":\n${lines.join("\n")}`);
};
