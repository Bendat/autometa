// The overview's line about flaky scenarios that passed, on a history of one run and of more.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openReport } from "./__tests__/open.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-flaky-line-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a scenario that passed on a retry, in a history of one run", () => {
  it("says it needed a retry, not that it flipped over runs", async () => {
    const document = await openReport(
      dir,
      "repeated-flaky-run",
      "",
      undefined,
      { history: join(dir, "history.jsonl") }
    );
    const hero = document.querySelector(".hero")?.textContent ?? "";
    expect(hero).toContain("passed, but only after a failed attempt.");
    expect(hero).not.toContain("flipped between");
  });
});
