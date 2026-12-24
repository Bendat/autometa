import { sharedState } from "@autometa/errors";
import { afterEach, describe, expect, it } from "vitest";

import { endCurrentEpoch, epochOf } from "../fixture-runtime";

/**
 * Version 2 of the epoch: a scope's store tracks what it built (`trackBuilt`), which a version 1 store does not have. A
 * process that holds both copies is told so (AM1021) instead of failing a fixture's cleanup with a TypeError.
 */
const refusal = (run: () => unknown): { code?: string; message: string } => {
  try {
    run();
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error("expected AM1021");
};

const older = sharedState<object>("@autometa/suite-tree/epoch", 1, "@autometa/suite-tree");

// Whichever version is left in the table, take it out: a handle of the other version would refuse to.
const seams = (): Map<string, unknown> | undefined =>
  (globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>)[Symbol.for("@autometa/seams")];

afterEach(async () => {
  if ((seams()?.get("@autometa/suite-tree/epoch") as { version?: number } | undefined)?.version === 2) {
    await endCurrentEpoch();
  }
  seams()?.delete("@autometa/suite-tree/epoch");
});

describe("the epoch's shared-state version", () => {
  it("is 2, and a copy that expects version 1 is refused with AM1021", () => {
    const epoch = epochOf();
    expect(sharedState("@autometa/suite-tree/epoch", 2, "@autometa/suite-tree").read()).toBe(epoch);
    const error = refusal(() => older.read());
    expect(error.code).toBe("AM1021");
    expect(error.message).toContain("@autometa/suite-tree keeps version 2 of it and @autometa/suite-tree expects version 1");
  });

  it("refuses an epoch that an older copy made first", () => {
    older.getOrCreate(() => ({ run: {}, worker: {} }));
    const error = refusal(() => epochOf());
    expect(error.code).toBe("AM1021");
    expect(error.message).toContain("keeps version 1 of it and @autometa/suite-tree expects version 2");
  });
});
