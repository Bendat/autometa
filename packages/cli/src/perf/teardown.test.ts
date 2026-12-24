import type { LoadTeardownFailure } from "@autometa/messages";
import { describe, expect, it } from "vitest";

import { mergeTeardownFailures, TEARDOWN_ERRORS_KEPT, teardownFailuresOfLoad } from "./teardown";

const session = (error: string, count = 1): LoadTeardownFailure => ({ kind: "fixture", name: "session", scope: "vu", error, count });
const till = (error: string): LoadTeardownFailure => ({ kind: "fixture", name: "session", scope: "worker", error, count: 1 });
const hook: LoadTeardownFailure = { kind: "hook", name: "AfterAll", hook: "afterAll", error: "gone", count: 1 };
const smokeOnly = (error: string): LoadTeardownFailure => ({ ...session(error, 0), smokePass: true });
const died = (worker: number): LoadTeardownFailure => ({ kind: "worker", worker, error: "ended", count: 1 });

describe("the tear-downs that failed after a load", () => {
  it("merges identical failures and adds their counts, the commonest first, whatever order they came in", () => {
    const failures = [hook, session("busy", 2), till("busy"), session("busy", 3), session("gone")];
    const merged = mergeTeardownFailures(failures);
    expect(merged).toEqual([session("busy", 5), session("gone"), till("busy"), hook]);
    expect(mergeTeardownFailures([...failures].reverse())).toEqual(merged);
  });

  it("keeps a few different errors of a fixture and counts the rest together", () => {
    const many = Array.from({ length: 200 }, (_, index) => session(`session ${index} would not close`));
    const kept = teardownFailuresOfLoad([...many, hook]);
    expect(kept).toHaveLength(TEARDOWN_ERRORS_KEPT + 2);
    expect(kept[TEARDOWN_ERRORS_KEPT]).toEqual(
      session(`${200 - TEARDOWN_ERRORS_KEPT} more different errors, not kept`, 200 - TEARDOWN_ERRORS_KEPT)
    );
    expect(kept.filter((failure) => failure.kind === "fixture").reduce((sum, { count }) => sum + count, 0)).toBe(200);
    expect(kept).toContainEqual(hook);
  });

  it("counts the load's own, and says when the smoke pass failed the same way", () => {
    expect(mergeTeardownFailures([smokeOnly("busy"), session("busy", 2), session("busy"), smokeOnly("gone")])).toStrictEqual([
      { ...session("busy", 3), smokePass: true },
      smokeOnly("gone"),
    ]);
  });

  it("keeps each worker that ended apart", () => {
    expect(teardownFailuresOfLoad([died(2), died(1)])).toStrictEqual([died(1), died(2)]);
  });

  it("is nothing when nothing failed", () => {
    expect(teardownFailuresOfLoad([])).toEqual([]);
  });
});
