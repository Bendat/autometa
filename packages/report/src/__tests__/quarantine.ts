import type { Envelope } from "@cucumber/messages";

/** A real standalone run of one scenario the quarantine file holds: it failed and the run succeeded. */
export const QUARANTINE_FIXTURE = "quarantine-held-run.ndjson";

export const held = {
  state: "held" as const,
  reason: "The till drops the second sale",
  owner: "till-team",
  since: "2026-01-02",
  issue: "TILL-9",
};

/** The envelopes with the scenario-outcome record replaced, so one real stream stands for the other endings. */
export function recordedAs(
  envelopes: Envelope[],
  record: Record<string, unknown>
): Envelope[] {
  for (const envelope of envelopes) {
    if (envelope.attachment?.mediaType.includes("scenario-outcome")) {
      envelope.attachment.body = JSON.stringify({ version: 1, ...record });
    }
  }
  return envelopes;
}
