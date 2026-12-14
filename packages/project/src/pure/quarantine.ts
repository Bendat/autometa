import { AM7001, AM7002, AM7003, AM7004, type ProjectDiagnostic } from "./diagnostics";

/**
 * The quarantine file (D-128): `autometa.quarantine.json` in the project root, a list of scenarios that are known
 * to fail, each with a reason, an owner and the day it was quarantined. This module is the file's schema, its
 * parser and the rule that matches an entry to a scenario. It reads no file and no clock: the loader gives it the
 * text and the day, so the same call works in the CLI, an editor and a test.
 */

/** The file's name, in the project root (the config's folder). */
export const QUARANTINE_FILE = "autometa.quarantine.json";

/** The keys every entry has, whichever way it names its scenario. */
type QuarantineBase = {
  /** Why the scenario is quarantined. Required. */
  readonly reason: string;
  /** Who is fixing it. Required. */
  readonly owner: string;
  /** The day it was quarantined, `YYYY-MM-DD`. Required. */
  readonly since: string;
  /** The last day the entry holds, `YYYY-MM-DD`, UTC. The entry holds through that day. */
  readonly expires?: string;
  /** A link to the tracker item. */
  readonly issue?: string;
};

/**
 * An entry that names a scenario by its feature file and its name (`rule` when two scenarios of the feature share the
 * name), or by an `@id:` tag. `example` narrows an outline to the rows whose named cells equal the given strings.
 */
export type QuarantineEntry =
  | (QuarantineBase & {
      /** Relative to the project root, forward slashes. */
      readonly feature: string;
      /** The scenario's name as written; for an outline, with its `<placeholders>`. */
      readonly scenario: string;
      readonly rule?: string;
      readonly example?: Readonly<Record<string, string>>;
    })
  | (QuarantineBase & {
      /** The value of an `@id:<value>` tag on the scenario or outline. */
      readonly id: string;
      readonly example?: Readonly<Record<string, string>>;
    });

/** The file as it is written. */
export type QuarantineFile = {
  readonly version: 1;
  readonly entries: readonly QuarantineEntry[];
};

const FILE_KEYS = ["$schema", "version", "entries"] as const;
const ENTRY_KEYS = ["feature", "rule", "scenario", "example", "id", "reason", "owner", "since", "expires", "issue"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const keyList = (keys: readonly string[]): string => keys.map((key) => `"${key}"`).join(", ");

/** The UTC day of an instant, `YYYY-MM-DD`: the clock the parser and the matcher are given. */
export const utcDay = (instant: Date): string => instant.toISOString().slice(0, 10);

/** True for a real calendar date written `YYYY-MM-DD` (`2027-02-30` is not one). */
const isDay = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return false;
  }
  const [year = 0, month = 0, day = 0] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

export type QuarantineParse = {
  /** The entries, in file order. Empty when the file is not valid. */
  readonly entries: readonly QuarantineEntry[];
  /** AM7001 findings, each with the index of the entry it is about when there is one. Empty when the file is valid. */
  readonly diagnostics: readonly ProjectDiagnostic[];
};

/**
 * Reads the file's text. Every way the file can be wrong is an AM7001 (an error, exit code 2), and all of them are
 * reported together, so one run names everything to fix:
 * - the text is not JSON, or is not an object with `entries` (an array) and `version: 1`;
 * - a key the schema does not have (at the top or in an entry);
 * - an entry without `reason`, `owner` or `since`, or one whose value is not a string;
 * - a date that is not `YYYY-MM-DD`, `expires` before `since`, or `since` after `today`;
 * - an entry that does not name exactly one scenario: `id` together with `feature`, `rule` or `scenario`, neither
 *   of them, or `feature` without `scenario`;
 * - an `example` that is not a non-empty object of strings.
 *
 * `today` is the day the entries are read on, `YYYY-MM-DD` in UTC (see {@link utcDay}).
 */
export const parseQuarantine = (text: string, options: { readonly today: string; readonly file?: string }): QuarantineParse => {
  const file = options.file ?? QUARANTINE_FILE;
  const diagnostics: ProjectDiagnostic[] = [];
  const report = (message: string, entry?: number): void => {
    diagnostics.push({
      code: AM7001,
      severity: "error",
      message: entry === undefined ? `${file}: ${message}` : `${file}, entries[${entry}]: ${message}`,
      file,
      ...(entry !== undefined ? { entry } : {}),
    });
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    report(`The file is not valid JSON (${error instanceof Error ? error.message : String(error)}).`);
    return { entries: [], diagnostics };
  }
  if (!isRecord(parsed)) {
    report('The file must be a JSON object with "version" and "entries".');
    return { entries: [], diagnostics };
  }
  for (const key of Object.keys(parsed)) {
    if (!(FILE_KEYS as readonly string[]).includes(key)) {
      report(`Unknown key "${key}". The file's keys are ${keyList(FILE_KEYS)}.`);
    }
  }
  if (parsed.version !== 1) {
    report('"version" must be 1.');
  }
  if (!Array.isArray(parsed.entries)) {
    report('"entries" must be an array.');
    return { entries: [], diagnostics };
  }

  const entries: QuarantineEntry[] = [];
  parsed.entries.forEach((raw: unknown, index) => {
    const before = diagnostics.length;
    const problem = (message: string): void => report(message, index);
    if (!isRecord(raw)) {
      problem("An entry must be an object.");
      return;
    }
    for (const key of Object.keys(raw)) {
      if (!(ENTRY_KEYS as readonly string[]).includes(key)) {
        problem(`Unknown key "${key}". An entry's keys are ${keyList(ENTRY_KEYS)}.`);
      }
    }

    const text = (key: string, required: boolean): string | undefined => {
      const value = raw[key];
      if (value === undefined) {
        if (required) {
          problem(`"${key}" is required.`);
        }
        return undefined;
      }
      if (typeof value !== "string" || value.trim().length === 0) {
        problem(`"${key}" must be a non-empty string.`);
        return undefined;
      }
      return value;
    };
    const reason = text("reason", true);
    const owner = text("owner", true);
    const since = text("since", true);
    const expires = text("expires", false);
    const issue = text("issue", false);
    const feature = text("feature", false);
    const scenario = text("scenario", false);
    const rule = text("rule", false);
    const id = text("id", false);

    for (const [key, value] of [["since", since], ["expires", expires]] as const) {
      if (value !== undefined && !isDay(value)) {
        problem(`"${key}" must be a date written YYYY-MM-DD, not "${value}".`);
      }
    }
    if (since !== undefined && isDay(since) && since > options.today) {
      problem(`"since" is ${since}, which is after today (${options.today}).`);
    }
    if (since !== undefined && expires !== undefined && isDay(since) && isDay(expires) && expires < since) {
      problem(`"expires" (${expires}) is before "since" (${since}).`);
    }

    const given = (key: string): boolean => raw[key] !== undefined;
    if (given("id") && (given("feature") || given("scenario") || given("rule"))) {
      problem('An entry names its scenario by "id", or by "feature" and "scenario" (and "rule"), not both.');
    } else if (!given("id") && !given("feature") && !given("scenario")) {
      problem(given("rule") ? '"rule" goes with "feature" and "scenario".' : 'An entry must name its scenario: by "id", or by "feature" and "scenario".');
    } else if (!given("id") && given("feature") !== given("scenario")) {
      problem('"feature" and "scenario" go together: an entry names a scenario by both.');
    }

    let example: Record<string, string> | undefined;
    if (raw.example !== undefined) {
      const cells = raw.example;
      if (!isRecord(cells) || Object.keys(cells).length === 0 || !Object.values(cells).every((cell) => typeof cell === "string")) {
        problem('"example" must be an object of strings, one for each column to match: { "method": "voucher" }.');
      } else {
        example = cells as Record<string, string>;
      }
    }

    if (diagnostics.length > before || reason === undefined || owner === undefined || since === undefined) {
      return;
    }
    const base = {
      reason,
      owner,
      since,
      ...(expires !== undefined ? { expires } : {}),
      ...(issue !== undefined ? { issue } : {}),
      ...(example !== undefined ? { example } : {}),
    };
    entries.push(
      id !== undefined
        ? { ...base, id }
        : { ...base, feature: feature as string, scenario: scenario as string, ...(rule !== undefined ? { rule } : {}) }
    );
  });

  return diagnostics.length > 0 ? { entries: [], diagnostics } : { entries, diagnostics };
};

/** A scenario or outline, as far as an entry can name it. The model's features give these. */
export type QuarantineScenario = {
  /** The feature file, relative to the project root. */
  readonly uri: string;
  readonly name: string;
  /** The line the scenario starts on. */
  readonly line: number;
  readonly kind: "scenario" | "outline";
  readonly rule?: string | undefined;
  /** The values of the `@id:` tags the scenario carries. */
  readonly ids: readonly string[];
  /** For an outline: each example row's cells by column name, in file order across the Examples blocks. */
  readonly rows?: readonly Readonly<Record<string, string>>[] | undefined;
};

/** Where an entry holds: one scenario, and for an outline the rows an `example` picked out. */
export type QuarantineMatch = {
  readonly uri: string;
  readonly line: number;
  /** Zero-based positions among the outline's rows, in file order across the Examples blocks. Absent: the whole scenario. */
  readonly rows?: readonly number[];
};

/**
 * What the matcher decided about one entry.
 * - `active`: it names exactly one scenario (or its rows) and holds.
 * - `expired` (AM7002): `expires` was before today. It holds nothing and is not matched.
 * - `unmatched` (AM7003): it names no scenario.
 * - `ambiguous` (AM7004): it names more than one scenario, or another entry names the same one (or the same rows).
 *   It holds nothing; `matches` lists the scenarios involved.
 */
export type QuarantineState = "active" | "expired" | "unmatched" | "ambiguous";

export type ResolvedQuarantineEntry = {
  /** The entry's index in the file's `entries`. */
  readonly index: number;
  readonly entry: QuarantineEntry;
  readonly state: QuarantineState;
  readonly matches: readonly QuarantineMatch[];
};

/** What the file holds against one project, in file order. Plain data, so it travels in the manifest. */
export type QuarantineResolution = {
  /** The file's name, as findings name it. */
  readonly file: string;
  readonly entries: readonly ResolvedQuarantineEntry[];
};

/** True when the entry's last day is before `today` (both `YYYY-MM-DD`, UTC): it holds through the `expires` day. */
export const isExpired = (entry: Pick<QuarantineBase, "expires">, today: string): boolean =>
  entry.expires !== undefined && entry.expires < today;

const ID_TAG = "@id:";

/** The values of the `@id:` tags in a tag list. */
export const idsOf = (tags: readonly string[]): string[] =>
  tags.filter((tag) => tag.startsWith(ID_TAG) && tag.length > ID_TAG.length).map((tag) => tag.slice(ID_TAG.length));

/**
 * The scenarios an entry names, with the rows it covers. An `example` keeps the rows whose named cells equal the given
 * strings; an outline none of whose rows do (or a scenario that is not an outline) is not named by the entry.
 */
const candidatesOf = (entry: QuarantineEntry, scenarios: readonly QuarantineScenario[]): QuarantineMatch[] => {
  const found: QuarantineMatch[] = [];
  for (const scenario of scenarios) {
    const named =
      "id" in entry
        ? scenario.ids.includes(entry.id)
        : scenario.uri === entry.feature && scenario.name === entry.scenario && (entry.rule === undefined || scenario.rule === entry.rule);
    if (!named) {
      continue;
    }
    if (entry.example === undefined) {
      found.push({ uri: scenario.uri, line: scenario.line });
      continue;
    }
    const cells = Object.entries(entry.example);
    const rows = (scenario.rows ?? []).flatMap((row, position) => (cells.every(([column, value]) => row[column] === value) ? [position] : []));
    if (rows.length > 0) {
      found.push({ uri: scenario.uri, line: scenario.line, rows });
    }
  }
  return found;
};

const sameScenario = (a: QuarantineMatch, b: QuarantineMatch): boolean => a.uri === b.uri && a.line === b.line;

/** True when two matches of one scenario cover a row (or the whole scenario) in common. */
const overlap = (a: QuarantineMatch, b: QuarantineMatch): boolean =>
  a.rows === undefined || b.rows === undefined || a.rows.some((row) => (b.rows as readonly number[]).includes(row));

/**
 * Matches every entry to the scenarios of the whole project (never the selection), and decides each one's state.
 * Entries are looked at in file order and the result keeps it.
 *
 * A scenario is named by its feature file and name (and its rule, when the entry gives one), or by an `@id:` tag; a
 * line number is never used. An outline's `example` narrows the entry to the rows whose named cells equal the given
 * strings, so two entries can hold two rows of one outline; two entries that cover a row in common conflict, and so
 * do an entry for the whole outline and an entry for any of its rows.
 *
 * `today` is `YYYY-MM-DD` in UTC. An entry holds through its `expires` day, so on the day after it is expired.
 */
export const matchQuarantine = (
  entries: readonly QuarantineEntry[],
  scenarios: readonly QuarantineScenario[],
  options: { readonly today: string; readonly file?: string }
): QuarantineResolution => {
  const candidates = entries.map((entry) => (isExpired(entry, options.today) ? undefined : candidatesOf(entry, scenarios)));

  // An entry with one candidate holds unless another such entry covers the same scenario's rows.
  const conflicting = new Set<number>();
  candidates.forEach((mine, index) => {
    const own = mine?.length === 1 ? mine[0] : undefined;
    if (own === undefined) {
      return;
    }
    candidates.forEach((theirs, other) => {
      const found = theirs?.length === 1 ? theirs[0] : undefined;
      if (other > index && found !== undefined && sameScenario(own, found) && overlap(own, found)) {
        conflicting.add(index);
        conflicting.add(other);
      }
    });
  });

  return {
    file: options.file ?? QUARANTINE_FILE,
    entries: entries.map((entry, index): ResolvedQuarantineEntry => {
      const found = candidates[index];
      if (found === undefined) {
        return { index, entry, state: "expired", matches: [] };
      }
      if (found.length === 0) {
        return { index, entry, state: "unmatched", matches: [] };
      }
      if (found.length > 1 || conflicting.has(index)) {
        return { index, entry, state: "ambiguous", matches: found };
      }
      return { index, entry, state: "active", matches: found };
    }),
  };
};

/** What a scenario's entry says, for a finding: `features/pay.feature, "Pay with <method>" (example method=voucher)` or `@id:checkout-17`. */
export const describeQuarantineTarget = (entry: QuarantineEntry): string => {
  const example = entry.example === undefined ? "" : ` (example ${Object.entries(entry.example).map(([column, value]) => `${column}=${value}`).join(", ")})`;
  if ("id" in entry) {
    return `@id:${entry.id}${example}`;
  }
  return `${entry.feature}${entry.rule !== undefined ? `, rule "${entry.rule}"` : ""}, "${entry.scenario}"${example}`;
};

/**
 * The findings the resolution gives, as the plan reports them: AM7002 (error), AM7003 (warning) and AM7004 (error),
 * each with the entry's index. An active entry gives none.
 */
export const quarantineFindings = (resolution: QuarantineResolution): ProjectDiagnostic[] =>
  resolution.entries.flatMap(({ index, entry, state, matches }): ProjectDiagnostic[] => {
    const where = `${resolution.file}, entries[${index}]`;
    const target = describeQuarantineTarget(entry);
    const facts = `Owner: ${entry.owner}, since ${entry.since}${entry.issue !== undefined ? `, ${entry.issue}` : ""}. Reason: ${entry.reason}.`;
    const base = { file: resolution.file, entry: index } as const;
    switch (state) {
      case "active":
        return [];
      case "expired":
        return [
          {
            code: AM7002,
            severity: "error",
            message:
              `${where}: the entry for ${target} expired on ${entry.expires}, so it holds nothing and the scenario runs as any other. ${facts}\n` +
              'Fix the scenario and remove the entry, or move "expires" later if the work is still going on.',
            ...base,
          },
        ];
      case "unmatched":
        return [
          {
            code: AM7003,
            severity: "warning",
            message:
              `${where}: the entry for ${target} matches no scenario. ${facts}\n` +
              "If the scenario was renamed or moved, correct the entry (or tag the scenario with @id:<value> and name it by id); if it was deleted or fixed, remove the entry.",
            ...base,
          },
        ];
      case "ambiguous": {
        const named = matches.map((match) => `${match.uri}:${match.line}`);
        const others = resolution.entries.filter(
          (other) => other.index !== index && other.state === "ambiguous" && other.matches.some((match) => matches.some((mine) => sameScenario(match, mine) && overlap(match, mine)))
        );
        const why =
          matches.length > 1
            ? `it matches ${matches.length} scenarios (${named.join(", ")})`
            : `entries[${others.map((other) => other.index).join("], entries[")}] name${others.length === 1 ? "s" : ""} the same scenario or rows (${named.join(", ")})`;
        return [
          {
            code: AM7004,
            severity: "error",
            message:
              `${where}: the entry for ${target} holds nothing, because ${why}. ${facts}\n` +
              'Name one scenario: add "rule", "example" or an @id: tag, or remove the entry that repeats it.',
            ...base,
          },
        ];
      }
    }
  });

/**
 * One entry that holds in a feature: what a host needs to hold the scenario at run time (slice Q2). `line` is the
 * scenario's line, `rows` the outline rows the entry's `example` picked out (absent: the whole scenario or outline).
 */
export type QuarantineHold = {
  /** The entry's index in the file's `entries`. */
  readonly index: number;
  readonly line: number;
  readonly rows?: readonly number[];
  readonly entry: QuarantineEntry;
};

/** The entries that hold in one feature, in file order. An entry that is expired, unmatched or ambiguous holds nothing, so it is not here. */
export const holdsFor = (resolution: QuarantineResolution | undefined, uri: string): QuarantineHold[] =>
  (resolution?.entries ?? []).flatMap(({ index, entry, state, matches }): QuarantineHold[] => {
    const match = state === "active" ? matches[0] : undefined;
    return match !== undefined && match.uri === uri
      ? [{ index, line: match.line, ...(match.rows !== undefined ? { rows: match.rows } : {}), entry }]
      : [];
  });
