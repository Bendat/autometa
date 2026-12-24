/**
 * The tear-downs that failed after a load (PF15), added up: identical ones are one entry with how many virtual users or
 * processes it happened in. The load's figures are not theirs to lose, so nothing here throws.
 */
import { redact } from "@autometa/env";
import type { LoadTeardownFailure } from "@autometa/messages";
import type { TeardownOrigin } from "@autometa/suite-tree/internal";

/** How much of one error is kept. */
export const TEARDOWN_MESSAGE_CHARS = 4000;

/** One failure as the load keeps it: masked in the process it happened in, then cut, so a cut leaves no part of a secret. */
export function teardownFailureOf(origin: TeardownOrigin): LoadTeardownFailure {
  const masked = redact(origin.error);
  const error = masked.length > TEARDOWN_MESSAGE_CHARS ? `${masked.slice(0, TEARDOWN_MESSAGE_CHARS)}…` : masked;
  return { ...origin, error, count: 1 };
}

/** How many different errors of one fixture or hook are kept; the rest are counted together in one more entry. */
export const TEARDOWN_ERRORS_KEPT = 5;

const subjectOf = (failure: LoadTeardownFailure): string =>
  JSON.stringify([failure.kind, failure.name, failure.kind === "fixture" ? failure.scope : null]);

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The same failures, each kind of failure once, the commonest first: the order workers answer in changes nothing. */
export function mergeTeardownFailures(failures: readonly LoadTeardownFailure[]): LoadTeardownFailure[] {
  const merged = new Map<string, LoadTeardownFailure>();
  for (const failure of failures) {
    const key = JSON.stringify([subjectOf(failure), failure.error]);
    merged.set(key, { ...failure, count: failure.count + (merged.get(key)?.count ?? 0) });
  }
  return [...merged.values()].sort(
    (a, b) => b.count - a.count || compare(subjectOf(a), subjectOf(b)) || compare(a.error, b.error)
  );
}

/**
 * What the load says and records: merged, and bounded, since an error that names a session or a time differs for every
 * user. Past {@link TEARDOWN_ERRORS_KEPT} different errors of one fixture or hook, the rest share an entry, so the
 * counts still add up.
 */
export function teardownFailuresOfLoad(failures: readonly LoadTeardownFailure[]): LoadTeardownFailure[] {
  const bySubject = new Map<string, LoadTeardownFailure[]>();
  for (const failure of mergeTeardownFailures(failures)) {
    const subject = subjectOf(failure);
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), failure]);
  }
  // One fixture's entries stay together, the shared one last.
  return [...bySubject.values()].flatMap((all) => {
    const rest = all.slice(TEARDOWN_ERRORS_KEPT);
    const first = rest[0];
    return first === undefined
      ? all
      : [
          ...all.slice(0, TEARDOWN_ERRORS_KEPT),
          { ...first, error: `${rest.length} more different errors, not kept`, count: rest.reduce((sum, { count }) => sum + count, 0) },
        ];
  });
}
