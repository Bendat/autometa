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

const tableOf = (): Map<string, Entry> => {
  const holder = globalThis as unknown as Record<symbol, Map<string, Entry> | undefined>;
  return (holder[SEAMS] ??= new Map());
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
 *
 * A handle holds nothing: each call looks the table up, so a handle made at load time stays right when the
 * table is replaced or the state cleared.
 *
 * @internal For Autometa's own packages. A host or a suite does not use it.
 */
export function sharedState<T>(name: string, version: number, owner: string): SharedState<T> {
  /** The entry, after checking that it has the version this copy expects. */
  const kept = (): Entry | undefined => {
    const entry = tableOf().get(name);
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
      tableOf().set(name, { version, owner, value });
      return value;
    },
    set: (value) => {
      const entry = kept();
      if (entry === undefined) {
        tableOf().set(name, { version, owner, value });
      } else {
        // The package that made the state stays its owner: a reader that puts a value back does not take it over.
        entry.value = value;
      }
    },
    clear: () => {
      if (kept() !== undefined) {
        tableOf().delete(name);
      }
    },
  };
}
