import type { SchemaParser, StatusCode } from "./types";

export class SchemaMap {
  private map: Map<StatusCode, SchemaParser>;

  constructor(map?: Map<StatusCode, SchemaParser> | SchemaMap) {
    if (map instanceof SchemaMap) {
      this.map = new Map(map.map);
      return;
    }
    this.map = map ? new Map(map) : new Map();
  }

  derive() {
    return new SchemaMap(this.map);
  }

  registerStatus(parser: SchemaParser, ...codes: StatusCode[]) {
    codes.forEach((code) => {
      this.map.set(code, parser);
    });
  }

  registerRange(parser: SchemaParser, from: StatusCode, to: StatusCode) {
    for (let code = from; code <= to; code++) {
      this.map.set(code as StatusCode, parser);
    }
  }

  validate(status: StatusCode, data: unknown, requireSchema: boolean) {
    const parser = this.getParser(status, requireSchema);
    if (!parser) {
      return data;
    }
    return runSchemaParser(parser, data, `status ${status}`);
  }

  getParser(status: StatusCode, requireSchema: boolean) {
    const parser = this.map.get(status);
    if (!parser && requireSchema) {
      throw new Error(
        `No schema parser registered for status code ${status} while requireSchema is true.`
      );
    }
    return parser ?? null;
  }

  toObject() {
    return Object.fromEntries(this.map) as Record<StatusCode, SchemaParser>;
  }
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
