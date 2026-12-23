import { DiagnosticError } from "@autometa/errors";
import { displayLocation } from "./location";

/** The diagnostic codes of the HTTP steps. */
export type HttpStepsErrorCode =
  | "AM4320"
  | "AM4321"
  | "AM4501"
  | "AM4502"
  | "AM4503"
  | "AM4504"
  | "AM4505"
  | "AM4506"
  | "AM4507"
  | "AM4508"
  | "AM4510";

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

/** A mistake in an HTTP step mapping or step, with its code. */
export class HttpStepsError extends DiagnosticError {
  readonly code: HttpStepsErrorCode;
  /** Where the mapping was written, when known. */
  readonly location?: string;

  constructor(code: HttpStepsErrorCode, message: string, options?: { location?: string; cause?: unknown }) {
    const location = options?.location ? displayLocation(options.location) : undefined;
    super(code, location ? `${location}: ${message}` : message, { cause: options?.cause });
    this.code = code;
    this.name = "HttpStepsError";
    if (location !== undefined) {
      this.location = location;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function httpStepsError(
  code: HttpStepsErrorCode,
  message: string,
  options?: { location?: string; cause?: unknown }
): HttpStepsError {
  return new HttpStepsError(code, message, options);
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) {
    prev[j] = j;
  }
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        (curr[j - 1] ?? 0) + 1,
        (prev[j] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost
      );
    }
    for (let j = 0; j <= n; j++) {
      prev[j] = curr[j] ?? 0;
    }
  }
  return prev[n] ?? 0;
}

export function nearest(needle: string, candidates: Iterable<string>, maxDistance = 3): string[] {
  const target = needle.toLowerCase();
  const ranked: { candidate: string; distance: number }[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    const distance = levenshtein(target, candidate.toLowerCase());
    if (distance <= maxDistance) {
      ranked.push({ candidate, distance });
    }
  }
  ranked.sort((left, right) => left.distance - right.distance || left.candidate.localeCompare(right.candidate));
  return ranked.slice(0, 3).map((entry) => entry.candidate);
}

export function didYouMean(needle: string, candidates: Iterable<string>, maxDistance = 3): string {
  const matches = nearest(needle, candidates, maxDistance);
  if (matches.length === 0) return "";
  return ` Did you mean ${matches.map((m) => `"${m}"`).join(", ")}?`;
}
