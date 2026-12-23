/**
 * Log entries (D-134): what `log(...)` and the captured console write for a step or a hook. An entry travels as an
 * `attachment` event whose media type is Cucumber's own log type, with the level and the source as parameters when they
 * differ from what Cucumber means by a log line. Nothing else builds or parses that string: use these three.
 */

/** The levels of a log entry, from the least to the most urgent. */
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

/** One of {@link LOG_LEVELS}. */
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Where an entry came from: the `log` API of the step world, or a console method Autometa captured. */
export type LogSource = "log" | "console";

/**
 * Cucumber's own media type for a line of log text. Its meaning is "an `info` line from the log API", which is why the
 * bare type is what `log(...)` at `info` writes, byte for byte as it did before levels existed.
 */
export const LOG_MEDIA_TYPE = "text/x.cucumber.log+plain";

/** The level and source of a log entry. */
export interface LogEntryInfo {
  /** How urgent the entry is. */
  readonly level: LogLevel;
  /** Who wrote it. */
  readonly source: LogSource;
}

/** A log entry read from an attachment. */
export interface LogEntry extends LogEntryInfo {
  /** The line of text. */
  readonly text: string;
}

const isLevel = (value: string | undefined): value is LogLevel => LOG_LEVELS.some((level) => level === value);

/**
 * The media type of an entry: {@link LOG_MEDIA_TYPE}, with `level=` and `source=` written only when they are not
 * `info` and `log`.
 *
 * @example
 * ```ts
 * import { logMediaType } from "@autometa/events";
 *
 * logMediaType({ level: "info", source: "log" });     // "text/x.cucumber.log+plain"
 * logMediaType({ level: "warn", source: "console" }); // "text/x.cucumber.log+plain;level=warn;source=console"
 * ```
 */
export function logMediaType(entry: Partial<LogEntryInfo>): string {
  const parameters: string[] = [];
  if (entry.level !== undefined && entry.level !== "info") {
    parameters.push(`level=${entry.level}`);
  }
  if (entry.source !== undefined && entry.source !== "log") {
    parameters.push(`source=${entry.source}`);
  }
  return parameters.length === 0 ? LOG_MEDIA_TYPE : `${LOG_MEDIA_TYPE};${parameters.join(";")}`;
}

/**
 * Reads an attachment as a log entry, or answers `undefined` when it is not one. The base type is compared without
 * case and without its parameters, so an entry written with a parameter this version does not know still reads. An
 * unknown `level` or `source` reads as the default (`info`, `log`): a newer writer's entry still shows.
 *
 * `body` is the text, decoded: a reader of an attachment whose encoding is base64 decodes it first.
 *
 * @example
 * ```ts
 * import { LOG_MEDIA_TYPE, readLogEntry } from "@autometa/events";
 *
 * readLogEntry({ mediaType: LOG_MEDIA_TYPE, body: "order placed" }); // { level: "info", source: "log", text: "order placed" }
 * ```
 */
export function readLogEntry(attachment: { readonly mediaType: string; readonly body: string }): LogEntry | undefined {
  const [base = "", ...parameters] = attachment.mediaType.split(";");
  if (base.trim().toLowerCase() !== LOG_MEDIA_TYPE) {
    return undefined;
  }
  let level: string | undefined;
  let source: string | undefined;
  for (const parameter of parameters) {
    const separator = parameter.indexOf("=");
    if (separator < 0) {
      continue;
    }
    const name = parameter.slice(0, separator).trim().toLowerCase();
    const value = parameter.slice(separator + 1).trim().toLowerCase();
    if (name === "level") {
      level = value;
    } else if (name === "source") {
      source = value;
    }
  }
  return {
    level: isLevel(level) ? level : "info",
    source: source === "console" ? "console" : "log",
    text: attachment.body,
  };
}
