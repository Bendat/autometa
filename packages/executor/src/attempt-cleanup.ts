/**
 * Stable code of the warning emitted when an attempt that timed out has not cleaned up (its step, After hooks and world
 * disposal) by the time the next attempt is due, and the next attempt starts anyway.
 */
export const ATTEMPT_CLEANUP_LATE_CODE = "AM3107";

/**
 * Waits for an abandoned attempt to settle before the next one starts, but never longer than `boundMs`. When the bound
 * passes first, warns once (a fixed message; the scenario and attempt go in the detail) and returns, so a step that never
 * settles cannot hold up the retry for ever.
 */
export async function waitForAttemptCleanup(
  settled: Promise<void>,
  boundMs: number | undefined,
  attempt: { readonly scenario: string; readonly attempt: number }
): Promise<void> {
  if (boundMs === undefined) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), boundMs);
  });
  const outcome = await Promise.race([settled.then(() => "settled" as const), bound]);
  clearTimeout(timer);
  if (outcome === "late") {
    warnCleanupLate(attempt);
  }
}

function warnCleanupLate({ scenario, attempt }: { readonly scenario: string; readonly attempt: number }): void {
  const message =
    "An attempt that timed out did not finish cleaning up within one more timeout, so the next attempt starts anyway";
  const detail = `Scenario ${scenario}, attempt ${attempt + 1}`;
  if (typeof process !== "undefined" && typeof process.emitWarning === "function") {
    process.emitWarning(message, { code: ATTEMPT_CLEANUP_LATE_CODE, detail });
    return;
  }
  console.warn(`${ATTEMPT_CLEANUP_LATE_CODE}: ${message} (${detail})`);
}
