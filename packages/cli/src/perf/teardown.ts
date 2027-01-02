/**
 * The tear-downs that failed after a load (PF15), added up: identical ones are one entry with how many virtual users or
 * processes it happened in. The load's figures are not theirs to lose, so nothing here throws.
 */
import { redact } from "@autometa/env";
import type { LoadTeardownFailure } from "@autometa/messages";
import type { TeardownOrigin } from "@autometa/suite-tree/internal";

/** How much of one error is kept. */
export const TEARDOWN_MESSAGE_CHARS = 4000;

/** Masked in the process it happened in, then cut, so a cut leaves no part of a secret. */
const kept = (message: string): string => {
  const masked = redact(message);
  return masked.length > TEARDOWN_MESSAGE_CHARS ? `${masked.slice(0, TEARDOWN_MESSAGE_CHARS)}…` : masked;
};

/**
 * What one process's tear-down failed at, each thing once: a feature's fixture that fails in every feature failed in
 * one process. Virtual users stay apart, since each is counted.
 */
export function processTeardownFailures(origins: readonly TeardownOrigin[]): TeardownOrigin[] {
  const failures = origins.map((origin) => ({ ...origin, error: kept(origin.error) }));
  return [...new Map(failures.map((failure) => [JSON.stringify(failure), failure])).values()];
}

/**
 * One failure as the load counts it: what failed in the smoke pass is said, and is not one of the load's own. What the
 * run does once (its fixtures, `AfterRun`) is the whole load's, and counted once, whichever process ran the smoke pass.
 */
export function teardownFailureOf({ virtualUser: _, ...origin }: TeardownOrigin, smokePass: boolean): LoadTeardownFailure {
  const once = origin.kind === "hook" ? origin.hook === "afterRun" : origin.scope === "run";
  return smokePass && !once ? { ...origin, count: 0, smokePass: true } : { ...origin, count: 1 };
}

/** A worker that went wrong once its figures were in: a failed tear-down, not a lost worker. */
export function workerTeardownFailure(worker: number, message: string): LoadTeardownFailure {
  return { kind: "worker", worker, error: kept(message), count: 1 };
}

/** How many different errors of one fixture or hook are kept; the rest are counted together in one more entry. */
export const TEARDOWN_ERRORS_KEPT = 5;

const subjectOf = (failure: LoadTeardownFailure): string => {
  if (failure.kind === "worker") return JSON.stringify([failure.kind, failure.worker]);
  if (failure.kind === "timeout") return JSON.stringify([failure.kind, failure.graceMs, failure.during?.kind, failure.during?.name]);
  return JSON.stringify([failure.kind, failure.name, failure.kind === "fixture" ? failure.scope : failure.hook]);
};

/** Two entries as one: their counts added, and the smoke pass's part kept. */
const together = (a: LoadTeardownFailure, b: LoadTeardownFailure): LoadTeardownFailure => {
  const count = a.count + b.count;
  return (a.kind === "fixture" || a.kind === "hook") && (b.kind === "fixture" || b.kind === "hook") && b.smokePass
    ? { ...a, count, smokePass: true }
    : { ...a, count };
};

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The same failures, each kind of failure once, the commonest first: the order workers answer in changes nothing. */
export function mergeTeardownFailures(failures: readonly LoadTeardownFailure[]): LoadTeardownFailure[] {
  const merged = new Map<string, LoadTeardownFailure>();
  for (const failure of failures) {
    const key = JSON.stringify([subjectOf(failure), failure.error]);
    const earlier = merged.get(key);
    merged.set(key, earlier === undefined ? failure : together(earlier, failure));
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
    return rest.length === 0
      ? all
      : [...all.slice(0, TEARDOWN_ERRORS_KEPT), { ...rest.reduce(together), error: `${rest.length} more different errors, not kept` }];
  });
}
