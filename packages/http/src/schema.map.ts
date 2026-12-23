import type { SchemaParser, StatusCode } from "./types";

/** A status class by its first digit: `4` is `"4xx"`. */
type ClassDigit = 1 | 2 | 3 | 4 | 5;

/** The schemas a client validates responses with, by status and by status class. */
export class SchemaMap {
  private map: Map<StatusCode, SchemaParser>;
  /** Schemas for a whole status class (`4` is `4xx`), used for a status of the class that has no schema of its own. */
  private classes: Map<ClassDigit, SchemaParser>;
  private described = false;

  constructor(map?: Map<StatusCode, SchemaParser> | SchemaMap) {
    if (map instanceof SchemaMap) {
      this.map = new Map(map.map);
      this.classes = new Map(map.classes);
      this.described = map.described;
      return;
    }
    this.map = map ? new Map(map) : new Map();
    this.classes = new Map();
  }

  /** A copy that can be changed without affecting this map. */
  derive() {
    return new SchemaMap(this);
  }

  /** `.returns({ ... })` filled this map: it describes the responses of a request, which a streamed body cannot be checked against. */
  markDescribed() {
    this.described = true;
  }

  /** Whether `.returns({ ... })` filled this map. */
  get describesResponses() {
    return this.described;
  }

  /** Uses `parser` for each of the statuses, replacing what they had. */
  registerStatus(parser: SchemaParser, ...codes: StatusCode[]) {
    codes.forEach((code) => {
      this.map.set(code, parser);
    });
  }

  /** Registers `parser` for every status of the class that has no schema of its own (`4` is `"4xx"`). */
  registerClass(parser: SchemaParser, digit: ClassDigit) {
    this.classes.set(digit, parser);
  }

  /** Uses `parser` for every status from `from` to `to`, both included. */
  registerRange(parser: SchemaParser, from: StatusCode, to: StatusCode) {
    for (let code = from; code <= to; code++) {
      this.map.set(code as StatusCode, parser);
    }
  }

  /**
   * Returns the body as the status's schema gives it, or unchanged when there is none; with `requireSchema`, none is an
   * error.
   */
  validate(status: StatusCode, data: unknown, requireSchema: boolean) {
    const parser = this.getParser(status, requireSchema);
    if (!parser) {
      return data;
    }
    // A status-class schema accepts an empty body without validating it: gateways send empty 401 and 403 responses (D-29).
    // The body is `undefined` then, whether the transport sent `null` or nothing, which is what `.returns` types it as.
    // A schema written for this status exactly still validates, whatever the body is.
    if (!this.map.has(status) && isEmptyBody(data)) {
      return undefined;
    }
    return runSchemaParser(parser, data, `status ${status}`);
  }

  /** The schema for a status (its own, else its class's) or `null`; with `requireSchema`, none is an error. */
  getParser(status: StatusCode, requireSchema: boolean) {
    const parser = this.map.get(status) ?? this.classes.get(Math.floor(status / 100) as ClassDigit);
    if (!parser && requireSchema) {
      throw new Error(
        `No schema parser registered for status code ${status} while requireSchema is true.`
      );
    }
    return parser ?? null;
  }

  /** The exact-status schemas as a record; status-class schemas are not included. */
  toObject() {
    return Object.fromEntries(this.map) as Record<StatusCode, SchemaParser>;
  }
}

/** No body: nothing arrived, or what arrived is empty text. */
function isEmptyBody(data: unknown) {
  return data === undefined || data === null || data === "";
}

export function runSchemaParser(parser: SchemaParser, data: unknown, contextLabel = "response"): unknown {
  if (typeof parser === "function") {
    return parser(data);
  }
  if (typeof parser === "object" && parser !== null && "~standard" in parser) {
    const outcome = parser["~standard"].validate(data);
    if (
      typeof outcome === "object" &&
      outcome !== null &&
      typeof (outcome as PromiseLike<unknown>).then === "function"
    ) {
      (outcome as PromiseLike<unknown>).then(undefined, () => undefined);
      throw new Error(
        "Standard Schema validation in HTTP.schema() must be synchronous; async schemas cannot run during synchronous response validation."
      );
    }
    const issues = (outcome as { issues?: readonly { message: string; path?: readonly unknown[] }[] }).issues;
    if (issues && issues.length > 0) {
      const formatted = issues
        .map((issue) => {
          const path = formatIssuePath(issue.path);
          return path ? `${path}: ${issue.message}` : issue.message;
        })
        .join("; ");
      throw new Error(`Schema validation failed for ${contextLabel}: ${formatted}`);
    }
    return (outcome as { value: unknown }).value;
  }
  if ("parse" in parser) {
    return parser.parse(data);
  }
  if ("validate" in parser) {
    return parser.validate(data);
  }
  return data;
}

function formatIssuePath(path: readonly unknown[] | undefined): string {
  if (!path || path.length === 0) {
    return "";
  }
  return path
    .map((segment) =>
      typeof segment === "object" && segment !== null && "key" in segment
        ? String((segment as { key: unknown }).key)
        : String(segment)
    )
    .join(".");
}
