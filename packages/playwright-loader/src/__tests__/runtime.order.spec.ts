import { describe, expect, it } from "vitest";

import { inCallOrder } from "../runtime";

/** A task that logs when it starts and ends, takes `ms` to settle, and resolves to its name. */
const task =
  (name: string, ms: number, log: string[]): (() => Promise<string>) =>
  async () => {
    log.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, ms));
    log.push(`end ${name}`);
    return name;
  };

describe("inCallOrder (D-116): tasks start one after another, in the order they were called", () => {
  it("starts each task when the one before it has settled, whatever the order they would finish in", async () => {
    const log: string[] = [];
    const results = await Promise.all([
      inCallOrder(task("one", 30, log)),
      inCallOrder(task("two", 5, log)),
      inCallOrder(task("three", 0, log)),
    ]);
    expect(results).toEqual(["one", "two", "three"]);
    expect(log).toEqual(["start one", "end one", "start two", "end two", "start three", "end three"]);
  });

  it("a task that rejects rejects its own caller only, and the next task still runs", async () => {
    const log: string[] = [];
    const failing = inCallOrder(async () => {
      log.push("start fail");
      throw new Error("boom");
    });
    const next = inCallOrder(task("next", 0, log));
    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("next");
    expect(log).toEqual(["start fail", "start next", "end next"]);
  });

  it("a task that throws before it returns a promise rejects its caller, and the queue goes on", async () => {
    const log: string[] = [];
    const thrown = inCallOrder((): Promise<string> => {
      throw new Error("sync boom");
    });
    const after = inCallOrder(task("after", 0, log));
    await expect(thrown).rejects.toThrow("sync boom");
    await expect(after).resolves.toBe("after");
    expect(log).toEqual(["start after", "end after"]);
  });
});
