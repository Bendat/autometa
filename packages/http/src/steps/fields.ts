import { httpStepsError } from "./errors";

export type PathSegment = string | number;

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

export function toCamelCase(phrase: string): string {
  const trimmed = phrase.trim();
  if (trimmed === "" || trimmed.includes(".") || trimmed.includes("[")) {
    return trimmed;
  }
  // Preserve single-token camelCase / lowercase identifiers such as "firstName" or "id".
  if (/^[a-z][A-Za-z0-9]*$/.test(trimmed)) {
    return trimmed;
  }
  const parts = trimmed
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return trimmed;
  }
  return parts
    .map((part, index) => {
      const lower = part.toLowerCase();
      if (index === 0) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
}

export function resolveFieldPath(name: string, fields?: Readonly<Record<string, string>>): string {
  const trimmed = name.trim();
  if (fields) {
    if (Object.prototype.hasOwnProperty.call(fields, trimmed)) {
      return fields[trimmed] as string;
    }
    const lower = trimmed.toLowerCase();
    for (const [key, mapped] of Object.entries(fields)) {
      if (key.trim().toLowerCase() === lower) {
        return mapped;
      }
    }
  }
  return toCamelCase(trimmed);
}

export function parsePath(path: string): PathSegment[] {
  const segments: PathSegment[] = [];
  let index = 0;
  const len = path.length;

  while (index < len) {
    const ch = path[index] as string;
    if (ch === ".") {
      index++;
      continue;
    }
    if (ch === "[") {
      const close = path.indexOf("]", index + 1);
      if (close === -1) {
        segments.push(path.slice(index));
        break;
      }
      const raw = path.slice(index + 1, close).trim();
      if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
        segments.push(raw.slice(1, -1));
      } else if (/^\d+$/.test(raw)) {
        segments.push(Number.parseInt(raw, 10));
      } else {
        segments.push(raw);
      }
      index = close + 1;
      continue;
    }
    let end = index;
    while (end < len && path[end] !== "." && path[end] !== "[") {
      end++;
    }
    const token = path.slice(index, end);
    if (token !== "") {
      segments.push(token);
    }
    index = end;
  }

  return segments;
}

export function getPathValue(root: unknown, path: string): { readonly found: boolean; readonly value: unknown } {
  if (path === "") {
    return { found: root !== undefined, value: root };
  }
  const segments = parsePath(path);
  let current: unknown = root;
  let prevSegment: PathSegment | undefined;

  for (const segment of segments) {
    if (current === null || current === undefined) {
      return { found: false, value: undefined };
    }
    if (typeof segment === "number") {
      if (!Array.isArray(current) || segment < 0 || segment >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[segment];
      prevSegment = segment;
      continue;
    }
    if (typeof current !== "object") {
      return { found: false, value: undefined };
    }
    const record = current as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(record, segment)) {
      current = record[segment];
      prevSegment = segment;
      continue;
    }
    if (prevSegment === "headers" || !Array.isArray(current)) {
      // HTTPResponse.headers is normalized lowercase; also support case-insensitive lookup under `.headers`.
      if (prevSegment === "headers") {
        const lower = segment.toLowerCase();
        if (Object.prototype.hasOwnProperty.call(record, lower)) {
          current = record[lower];
          prevSegment = segment;
          continue;
        }
        const matchedKey = Object.keys(record).find((key) => key.toLowerCase() === lower);
        if (matchedKey !== undefined) {
          current = record[matchedKey];
          prevSegment = segment;
          continue;
        }
      }
    }
    return { found: false, value: undefined };
  }

  return { found: true, value: current };
}

export function setPathValue(target: unknown, path: string, value: unknown): unknown {
  const segments = parsePath(path);
  if (segments.length === 0) {
    return value;
  }
  for (const segment of segments) {
    if (typeof segment === "string" && FORBIDDEN_SEGMENTS.has(segment)) {
      throw httpStepsError("AM4501", `refusing unsafe path segment "${segment}" in "${path}".`);
    }
  }
  return assignAt(target, segments, 0, value);
}

function assignAt(current: unknown, segments: readonly PathSegment[], index: number, value: unknown): unknown {
  const segment = segments[index] as PathSegment;
  const isLast = index === segments.length - 1;

  if (typeof segment === "number") {
    const arr = Array.isArray(current) ? [...current] : [];
    arr[segment] = isLast ? value : assignAt(arr[segment], segments, index + 1, value);
    return arr;
  }

  const obj: Record<string, unknown> =
    typeof current === "object" && current !== null && !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
  obj[segment] = isLast ? value : assignAt(obj[segment], segments, index + 1, value);
  return obj;
}
