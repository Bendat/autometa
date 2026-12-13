import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { DotenvSyntaxError, parseDotenv } from "./dotenv";
import { EnvError, isParseFailure } from "./errors";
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
  /** Look the process environment up without regard to case, as Windows does. Defaults to running on win32. */
  readonly caseInsensitive?: boolean;
}

/** What every layer gave, by key, with where each value came from. Built once, then each node picks its keys. */
export interface EnvPool {
  readonly values: ReadonlyMap<string, { readonly value: string; readonly source: EnvSource }>;
  /** The value of a key: its entry in `values`, or, where the process environment ignores case, the process variable that differs only by case. */
  get(key: string): { readonly value: string; readonly source: EnvSource } | undefined;
  /** The files that were read, in order. */
  readonly files: readonly string[];
  /** One-line notices for the person running (a `.local` file skipped in CI, a profile name that cannot name a file). */
  readonly notices: readonly string[];
  readonly environment: string;
}

/**
 * The text of a `.env` file: UTF-8 (a byte order mark is dropped), or UTF-16 with a byte order mark, which is what
 * `echo KEY=value > .env` writes in Windows PowerShell 5. UTF-16 without a mark cannot be told from a binary file, so
 * it is refused with a message instead of being read as nothing.
 */
export const decodeEnvFile = (buffer: Buffer, name: string): string => {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.toString("utf16le", 2);
  }
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    let text = "";
    for (let at = 2; at + 1 < buffer.length; at += 2) {
      text += String.fromCharCode(buffer.readUInt16BE(at));
    }
    return text;
  }
  if (buffer.includes(0)) {
    throw new EnvError("AM2524", `${name} cannot be read: it holds NUL bytes, so it is not UTF-8 text. Save it as UTF-8.`);
  }
  return buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? buffer.toString("utf8", 3) : buffer.toString("utf8");
};

const isSafeName = (name: string): boolean =>
  name !== "" && [...name].every((char) => (char >= "A" && char <= "Z") || (char >= "a" && char <= "z") || (char >= "0" && char <= "9") || char === "_" || char === "-" || char === ".") && !name.includes("..");

/**
 * Reads the layers, lowest priority first: `.env`, `.env.{environment}`, `.env.local`, `.env.{environment}.local`,
 * the process environment, then `--env`. A blank value counts as not set, so it never hides a lower layer.
 */
export const loadEnvPool = (options: EnvSourceOptions): EnvPool => {
  const processEnv = options.processEnv ?? process.env;
  const insensitive = options.caseInsensitive ?? process.platform === "win32";
  const read =
    options.readFile ??
    ((path: string) => {
      if (!existsSync(path)) {
        return undefined;
      }
      const name = path.slice(options.root.length + 1);
      let bytes: Buffer;
      try {
        bytes = readFileSync(path);
      } catch (error) {
        // A file that is there and cannot be read (permissions, a folder of that name) is the file's problem, named.
        const why = (error as { code?: unknown }).code;
        throw new EnvError("AM2524", `${name} cannot be read: ${typeof why === "string" ? why : "the file system refused it"}. Check that the file is readable.`);
      }
      return decodeEnvFile(bytes, name);
    });
  const ci = options.ci ?? ["true", "1"].includes((processEnv["CI"] ?? "").trim().toLowerCase());
  const values = new Map<string, { value: string; source: EnvSource }>();
  const notices: string[] = [];
  const files: string[] = [];
  const usable = options.environment !== "default" && isSafeName(options.environment);
  if (options.environment !== "default" && !usable) {
    notices.push(`The profile name "${options.environment}" cannot be part of a file name, so its .env files were not read.`);
  }
  const fromProcess = (name: string): string | undefined => {
    const value = processEnv[name];
    return value !== undefined && value.trim() !== "" ? value : undefined;
  };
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
    let entries;
    try {
      entries = parseDotenv(text, lookup, fromProcess);
    } catch (error) {
      if (error instanceof DotenvSyntaxError) {
        throw new EnvError("AM2524", `${name}:${error.line}: ${error.message}.`);
      }
      throw error;
    }
    for (const entry of entries) {
      if (entry.value.trim() !== "") {
        values.set(entry.key, { value: entry.value, source: `file:${name}:${entry.line}` });
      }
    }
  }
  const folded = new Map<string, { value: string; source: EnvSource }>();
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined && value.trim() !== "") {
      values.set(key, { value, source: "process" });
      if (insensitive) {
        folded.set(key.toUpperCase(), { value, source: "process" });
      }
    }
  }
  for (const [key, value] of Object.entries(options.overrides ?? {})) {
    if (value.trim() !== "") {
      values.set(key, { value, source: "cli" });
    }
  }
  const get = (key: string): { readonly value: string; readonly source: EnvSource } | undefined => {
    const exact = values.get(key);
    if (exact !== undefined && (exact.source === "process" || exact.source === "cli")) {
      return exact;
    }
    return folded.get(key.toUpperCase()) ?? exact;
  };
  return { values, get, files, notices, environment: options.environment };
};

/** One node's env: the parsed values (only the keys that have one), where each came from, and what is wrong. */
export interface ResolvedNodeEnv {
  readonly values: Readonly<Record<string, unknown>>;
  readonly sources: Readonly<Record<string, EnvSource>>;
  /** Required keys that no layer sets and that have no default. */
  readonly missing: readonly string[];
  /** Values that do not parse, or fail a `narrow` check: the key and what was wrong, never a secret's value. */
  readonly invalid: readonly { readonly key: string; readonly message: string }[];
  /** Every key of the node that is secret, with or without a value. */
  readonly secretKeys: readonly string[];
  /** The texts of each secret key that has a value (as written, and as parsed), for the redactor. */
  readonly secrets: Readonly<Record<string, readonly string[]>>;
}

type Parsed = { ok: true; value: unknown } | { ok: false; message: string };

const parseValue = (key: string, raw: string, source: EnvSource, state: NonNullable<ReturnType<typeof readVar>>): Parsed => {
  try {
    const value = state.parse(raw);
    const failed = state.guards.findIndex((guard) => !guard(value));
    return failed === -1 ? { ok: true, value } : { ok: false, message: `${key}: the value from ${source} does not satisfy the narrowing check of this node` };
  } catch (error) {
    if (!isParseFailure(error)) {
      throw error;
    }
    // A validator's issue text can quote what it was given: a secret gets the message that does not.
    const said = state.secret && error.safeMessage !== undefined ? error.safeMessage : error.message;
    const got = state.secret ? `a value of ${raw.length} characters` : JSON.stringify(raw);
    return { ok: false, message: `${key}: ${said}, got ${got} (from ${source})` };
  }
};

/** Whether a value is a plain object or an array, which a default or a parsed value can hold and a step could change. */
const isPlain = (value: unknown): value is object => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
};

/** Freezes arrays and plain objects all the way down, so a step cannot change what another scenario will read. */
const freezeDeep = (value: unknown, seen = new Set<object>()): unknown => {
  if (isPlain(value) && !seen.has(value)) {
    seen.add(value);
    for (const inner of Object.values(value)) {
      freezeDeep(inner, seen);
    }
    Object.freeze(value);
  }
  return value;
};

/** A default that is not text is the one stored in the schema: each resolution works on a copy. */
const copyOf = (value: unknown): unknown => {
  if (!isPlain(value)) {
    return value;
  }
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
};

/** Every string inside a list or an object (to a depth no env value reaches): a step prints one item or field, not the whole. */
const leavesOf = (value: unknown, into: Set<string>, depth = 0): void => {
  if (typeof value === "string") {
    into.add(value);
  } else if (depth < 12 && typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) {
      leavesOf(inner, into, depth + 1);
    }
  }
};

/** The texts a secret can appear as: what was written, what parsed to, a non-text value as JSON, and each string inside it. */
const textsOf = (raw: string | undefined, value: unknown): string[] => {
  const texts = new Set<string>();
  if (raw !== undefined) {
    texts.add(raw);
  }
  if (typeof value === "string") {
    texts.add(value);
  } else if (value !== undefined && value !== null) {
    try {
      const json = JSON.stringify(value);
      if (json !== undefined) {
        texts.add(json);
      }
    } catch {
      // A value that is not JSON has no other text than the one it was written as.
    }
    if (typeof value !== "object") {
      texts.add(String(value));
    } else {
      leavesOf(value, texts);
    }
  }
  return [...texts];
};

/** Parses and checks the keys of one node's schema against the pool. Never throws for a bad value: it reports it. */
export const resolveNodeEnv = (schema: SchemaValue, pool: Pick<EnvPool, "get">): ResolvedNodeEnv => {
  const values: Record<string, unknown> = {};
  const sources: Record<string, string> = {};
  const secrets: Record<string, readonly string[]> = {};
  const secretKeys: string[] = [];
  const missing: string[] = [];
  const invalid: { key: string; message: string }[] = [];
  for (const [key, variable] of Object.entries(schema.shape)) {
    const state = readVar(variable);
    if (state === undefined) {
      continue;
    }
    if (state.secret) {
      secretKeys.push(key);
    }
    const found = pool.get(key);
    let raw = found?.value;
    let source = found?.source ?? "default";
    if (state.secret && raw !== undefined) {
      // Whether or not it parses, the text is a secret from here on.
      secrets[key] = [raw];
    }
    if (raw === undefined && state.hasDefault && typeof state.defaultValue !== "string") {
      const value = copyOf(state.defaultValue);
      if (state.guards.some((guard) => !guard(value))) {
        invalid.push({ key, message: `${key}: the default does not satisfy the narrowing check of this node` });
        continue;
      }
      values[key] = freezeDeep(value);
      sources[key] = "default";
      if (state.secret) {
        secrets[key] = textsOf(undefined, value);
      }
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
      values[key] = freezeDeep(parsed.value);
      sources[key] = source;
      if (state.secret) {
        secrets[key] = textsOf(raw, parsed.value);
      }
    } else {
      invalid.push({ key, message: parsed.message });
    }
  }
  return { values, sources, missing, invalid, secretKeys, secrets };
};

/** The aggregated report of a node whose env is wrong: every missing key and every bad value, in one message (AM2524). */
export const envProblem = (node: string, resolved: ResolvedNodeEnv, pool: Pick<EnvPool, "environment" | "files"> & { readonly notices?: readonly string[] }): EnvError => {
  const tried = [...pool.files, "the process environment"].join(", ");
  const lines = [
    ...(resolved.missing.length > 0
      ? [`  missing: ${resolved.missing.join(", ")} (no value in ${tried}, and no default)`]
      : []),
    ...resolved.invalid.map((problem) => `  invalid: ${problem.message}`),
    ...(pool.notices ?? []).map((notice) => `  note: ${notice}`),
  ];
  return new EnvError("AM2524", `The env of "${node}" could not be resolved for the profile "${pool.environment}":\n${lines.join("\n")}`);
};
