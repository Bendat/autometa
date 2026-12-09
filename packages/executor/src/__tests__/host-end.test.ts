import { afterEach, describe, expect, it } from "vitest";

import { hasHostEnd, onHostEnd, runHostEnd } from "../host-end";

const KEY = Symbol.for("@autometa/executor/host-end");
afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[KEY];
});

describe("work that waits for the end of the host", () => {
  it("is empty until something asks", () => {
    expect(hasHostEnd()).toBe(false);
    onHostEnd(() => undefined);
    expect(hasHostEnd()).toBe(true);
  });

  it("runs every handler in the order they were added, and keeps them for the next file of the worker", async () => {
    const log: string[] = [];
    onHostEnd(() => log.push("first"));
    onHostEnd(async () => {
      await Promise.resolve();
      log.push("second");
    });
    await runHostEnd();
    await runHostEnd();
    expect(log).toEqual(["first", "second", "first", "second"]);
  });

  it("asking twice with the same handler runs it once", async () => {
    let calls = 0;
    const handler = (): void => {
      calls += 1;
    };
    onHostEnd(handler);
    onHostEnd(handler);
    await runHostEnd();
    expect(calls).toBe(1);
  });

  it("runs the rest after a handler fails, and reports what failed", async () => {
    const log: string[] = [];
    onHostEnd(() => {
      throw new Error("pool stuck");
    });
    onHostEnd(() => log.push("still ran"));
    await expect(runHostEnd()).rejects.toThrow("pool stuck");
    expect(log).toEqual(["still ran"]);
    onHostEnd(() => {
      throw new Error("lock stuck");
    });
    await expect(runHostEnd()).rejects.toThrow(/2 things failed at the end of the run[\s\S]*pool stuck[\s\S]*lock stuck/);
  });

  it("keeps each failure as the cause of the combined error, so a host can report them one by one", async () => {
    const first = new Error("pool stuck");
    const second = new Error("lock stuck");
    onHostEnd(() => {
      throw first;
    });
    onHostEnd(() => {
      throw second;
    });
    const error = (await runHostEnd().catch((caught: unknown) => caught)) as Error;
    expect((error as { cause?: unknown }).cause).toEqual([first, second]);
  });
});
