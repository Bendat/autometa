import type { SpecOperation, SpecServer } from "./model";

/** The operation a request matched in a spec. The same shape `@autometa/http` asks a spec for. */
export interface SpecMatch {
  /** The operation's `operationId`, or the id derived from its method and path. */
  readonly operationId: string;
  /** The spec's path template, such as `/orders/{orderId}`. */
  readonly template: string;
  /**
   * True when more than one template fitted the request and the tie-break chose this one: the
   * template with the fewest parameter segments, then the longest literal prefix. A concrete path
   * (`/orders/recent` next to `/orders/{orderId}`) wins by OpenAPI's own rule and is not ambiguous.
   */
  readonly ambiguous: boolean;
}

/** One segment of a template: the text between `{...}` placeholders. `["orders"]` has no placeholder; `["", ".json"]` is `{id}.json`. */
type SegmentParts = readonly string[];

interface Candidate {
  readonly operation: SpecOperation;
  readonly segments: readonly SegmentParts[];
  /** How many segments contain a placeholder. */
  readonly parameterSegments: number;
  /** Characters of the template before its first placeholder. */
  readonly literalPrefix: number;
  readonly order: number;
}

const splitSegments = (path: string): string[] => path.split("/").filter((segment) => segment.length > 0);

/** Splits `a{x}b{y}` into its literal parts, `["a", "b", ""]`. A segment without `{` is one part. */
const partsOf = (segment: string): SegmentParts => {
  const parts: string[] = [];
  let rest = segment;
  for (;;) {
    const open = rest.indexOf("{");
    const close = open < 0 ? -1 : rest.indexOf("}", open);
    if (open < 0 || close < 0) {
      parts.push(decode(rest));
      return parts;
    }
    parts.push(decode(rest.slice(0, open)));
    rest = rest.slice(close + 1);
  }
};

/** Percent-decoding, applied alike to request segments, template literals and server prefixes, so `a%20b` and `a b` are one name. */
function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Whether a request segment fits a template segment. Placeholders match one or more characters
 * and never a `/`. Scanned with `indexOf`, so a hostile path cannot make it backtrack.
 */
const segmentMatches = (parts: SegmentParts, text: string): boolean => {
  if (parts.length === 1) return parts[0] === text;
  const first = parts[0] as string;
  const last = parts[parts.length - 1] as string;
  if (text.length < first.length + last.length + (parts.length - 1)) return false;
  if (!text.startsWith(first) || !text.endsWith(last)) return false;
  let at = first.length;
  const end = text.length - last.length;
  for (let index = 1; index < parts.length - 1; index += 1) {
    const part = parts[index] as string;
    // Each placeholder takes at least one character.
    const found = part === "" ? at + 1 : text.indexOf(part, at + 1);
    if (found < 0 || found + part.length > end) return false;
    at = found + part.length;
  }
  return end - at >= 1;
};

/** The path of the first server, as segments, when it is a plain path (`/api`, or `https://host/api`). */
const serverPrefix = (servers: readonly SpecServer[]): string[] => {
  const url = servers[0]?.url;
  if (url === undefined || url.includes("{")) return [];
  const origin = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url);
  const path = origin ? url.slice(origin[0].length) : url;
  const slash = path.indexOf("/");
  if (origin ? slash < 0 : !path.startsWith("/")) return [];
  return splitSegments(origin ? path.slice(slash) : path).map(decode);
};

/**
 * Builds the function that names the operation a call belongs to, from its method and its path
 * relative to the client's base URL (design 7.1):
 *
 * 1. concrete paths first (`/orders/recent` before `/orders/{id}`);
 * 2. then the template with the fewest parameter segments;
 * 3. then the longest literal prefix.
 *
 * If the spec's first server has a path (`/api`) and the request path starts with it, that prefix
 * is stripped before matching.
 */
export const createMatcher = (
  operations: readonly SpecOperation[],
  servers: readonly SpecServer[] = []
): ((method: string, path: string) => SpecMatch | undefined) => {
  const prefix = serverPrefix(servers);
  const byMethod = new Map<string, Candidate[]>();
  operations.forEach((operation, order) => {
    const segments = splitSegments(operation.path).map(partsOf);
    const brace = operation.path.indexOf("{");
    const candidate: Candidate = {
      operation,
      segments,
      parameterSegments: segments.filter((parts) => parts.length > 1).length,
      literalPrefix: brace < 0 ? operation.path.length : brace,
      order,
    };
    const method = operation.method.toUpperCase();
    byMethod.set(method, [...(byMethod.get(method) ?? []), candidate]);
  });

  return (method, path) => {
    const candidates = byMethod.get(method.toUpperCase());
    if (!candidates) return undefined;
    // A query string or fragment is not part of the path.
    const clean = path.split("#")[0]?.split("?")[0] ?? "";
    let segments = splitSegments(clean).map(decode);
    if (prefix.length > 0 && prefix.every((part, index) => segments[index] === part)) {
      segments = segments.slice(prefix.length);
    }
    const fits = candidates.filter(
      (candidate) =>
        candidate.segments.length === segments.length &&
        candidate.segments.every((parts, index) => segmentMatches(parts, segments[index] as string))
    );
    if (fits.length === 0) return undefined;
    const concrete = fits.find((candidate) => candidate.parameterSegments === 0);
    if (concrete) return answer(concrete, false);
    const [best] = [...fits].sort(
      (a, b) => a.parameterSegments - b.parameterSegments || b.literalPrefix - a.literalPrefix || a.order - b.order
    );
    return answer(best as Candidate, fits.length > 1);
  };
};

const answer = (candidate: Candidate, ambiguous: boolean): SpecMatch => ({
  operationId: candidate.operation.id,
  template: candidate.operation.path,
  ambiguous,
});
