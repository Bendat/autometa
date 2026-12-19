import { DiagnosticError } from "./diagnostic-error";

/**
 * What a package keeps in process-wide state (D-114): a handle to one value that every copy of the package, and
 * every package that reads it, share through one table.
 *
 * @internal For Autometa's own packages. A host or a suite does not use it.
 */
export interface SharedState<T> {
  /** The value, or `undefined` when no copy has made it. Throws AM1021 when another version keeps it. */
  read(): T | undefined;
  /** The value, made by `create` when none exists yet. Throws AM1021 when another version keeps it. */
  getOrCreate(create: () => T): T;
  /** Replaces the value. Throws AM1021 when another version keeps it. */
  set(value: T): void;
  /** Forgets the value. Throws AM1021 when another version keeps it. */
  clear(): void;
}

/** One entry of the table. This shape is the only thing frozen across versions of this package, for good. */
interface Entry {
  readonly version: number;
  readonly owner: string;
  value: unknown;
}

/** Where the table lives: one registered symbol on `globalThis`, shared by every copy of every package. */
const SEAMS = Symbol.for("@autometa/seams");

/**
 * Where the table of process-lifetime states lives: one registered symbol on Node's `os` module. A core module is the one
 * thing every sandbox of a process shares: Jest gives each test file a `globalThis` of its own, so a state on `globalThis`
 * is new to the second test file a worker runs, and a state on `os` is not.
 */
const PROCESS_SEAMS = Symbol.for("@autometa/errors/process-seams");

/** How long a state lives: with the sandbox's `globalThis` (the default), or with the process. */
export type Lifetime = "global" | "process";

export interface SharedStateOptions {
  /**
   * `"global"` (the default): held on `globalThis`, shared by every copy of a package in one sandbox. `"process"`: held on
   * the process-wide anchor, so it also outlives a sandbox, as Jest's per-file one. A name is of one lifetime: the two kinds
   * are two tables.
   */
  readonly lifetime?: Lifetime;
}

/**
 * The process-wide anchor: Node's `os` module, reached through `process.getBuiltinModule` so that this package imports no
 * `node:` module and stays safe in a browser. Where there is no such function (a browser) the anchor is `globalThis`, which
 * is then the one thing a page shares.
 */
const processAnchor = (): object => {
  const getBuiltinModule = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule;
  return (typeof getBuiltinModule === "function" ? getBuiltinModule("node:os") : undefined) ?? globalThis;
};

const tableOf = (lifetime: Lifetime): Map<string, Entry> => {
  const holder = (lifetime === "process" ? processAnchor() : globalThis) as unknown as Record<symbol, Map<string, Entry> | undefined>;
  return (holder[lifetime === "process" ? PROCESS_SEAMS : SEAMS] ??= new Map());
};

/** The package a state belongs to: the name is `@autometa/<package>/<state>`. */
const packageOfState = (name: string, keeper: string): string => {
  const match = /^(@[^/]+\/[^/]+)\//u.exec(name);
  return match?.[1] ?? keeper;
};

const mismatch = (name: string, kept: Entry, version: number, owner: string): DiagnosticError => {
  const keeper = packageOfState(name, kept.owner);
  return new DiagnosticError(
    "AM1021",
    `Two Autometa packages in this process disagree about "${name}": ${kept.owner} keeps version ${kept.version} of it ` +
      `and ${owner} expects version ${version}. Install releases that were published together: ` +
      `run "pnpm why ${keeper}" (or "npm ls ${keeper}") to see what brings each, then update or dedupe.`,
    { exitCode: 3 }
  );
};

/**
 * The state `name` that copies of a package share: kept in one table, `globalThis[Symbol.for("@autometa/seams")]`,
 * beside its `version` and the package that kept it. Every package that needs state shared between copies of
 * itself, or with another package, goes through here, and none touches `globalThis` for it.
 *
 * - `name` is `@autometa/<package>/<kebab-name>`: the package that owns the state, and what it is.
 * - `version` is a whole number the owner raises when the shape of the value changes in a way an older copy
 *   cannot use. It is not part of the key: one key and a version beside the value is what lets either side see
 *   the other, and a copy that expects another version throws AM1021 (exit code 3) at the call that found out,
 *   whether it reads or writes. The state that was there is left as it was.
 * - `owner` is the name of the calling package, for the message.
 * - `options.lifetime` is `"process"` for state that must outlive a sandbox: Jest runs each test file of a worker in a
 *   sandbox with a `globalThis` of its own, so a count a worker keeps across its files lives on the process-wide anchor
 *   (`Symbol.for("@autometa/errors/process-seams")` on `node:os`) instead. It is the same state in every other respect:
 *   one name, a version beside the value, AM1021 for a copy that expects another.
 *
 * A handle holds nothing: each call looks the table up, so a handle made at load time stays right when the
 * table is replaced or the state cleared.
 *
 * @internal For Autometa's own packages. A host or a suite does not use it.
 */
export function sharedState<T>(name: string, version: number, owner: string, options: SharedStateOptions = {}): SharedState<T> {
  const lifetime = options.lifetime ?? "global";
  /** The entry, after checking that it has the version this copy expects. */
  const kept = (): Entry | undefined => {
    const entry = tableOf(lifetime).get(name);
    if (entry !== undefined && entry.version !== version) {
      throw mismatch(name, entry, version, owner);
    }
    return entry;
  };
  return {
    read: () => kept()?.value as T | undefined,
    getOrCreate: (create) => {
      const entry = kept();
      if (entry !== undefined) {
        return entry.value as T;
      }
      const value = create();
      tableOf(lifetime).set(name, { version, owner, value });
      return value;
    },
    set: (value) => {
      const entry = kept();
      if (entry === undefined) {
        tableOf(lifetime).set(name, { version, owner, value });
      } else {
        // The package that made the state stays its owner: a reader that puts a value back does not take it over.
        entry.value = value;
      }
    },
    clear: () => {
      if (kept() !== undefined) {
        tableOf(lifetime).delete(name);
      }
    },
  };
}
