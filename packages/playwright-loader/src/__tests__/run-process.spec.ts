import { describe, expect, it } from "vitest";

import { run } from "./support/run-process";

/** A process that writes what it is, starts a child of its own, and then never exits. */
const NEVER_EXITS = `
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 600000)"], { stdio: "ignore" });
console.log("parent " + process.pid);
console.log("grandchild " + child.pid);
setTimeout(() => undefined, 600000);
`;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const pidOf = (output: string, who: string): number => {
  const found = new RegExp(`^${who} (\\d+)$`, "mu").exec(output);
  expect(found, `the process said who it was\n${output}`).not.toBeNull();
  return Number(found?.[1]);
};

const goneWithin = async (pid: number, milliseconds: number): Promise<boolean> => {
  const until = Date.now() + milliseconds;
  while (Date.now() < until) {
    if (!alive(pid)) {
      return true;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !alive(pid);
};

describe("run", () => {
  it("returns what a process that ends printed, and its exit code", async () => {
    const outcome = await run(["-e", `console.log("hello"); console.error("oops"); process.exit(3)`], process.cwd(), process.env);
    expect(outcome.code).toBe(3);
    expect(outcome.timedOut).toBe(false);
    expect(outcome.output).toContain("hello");
    expect(outcome.output).toContain("oops");
  });

  it("gives up on a process that never exits: it returns within the timeout, with the output so far, and the whole tree is gone", async () => {
    const startedAt = Date.now();
    const outcome = await run(["-e", NEVER_EXITS], process.cwd(), process.env, { timeoutMs: 1_500 });
    const waited = Date.now() - startedAt;

    expect(outcome.timedOut).toBe(true);
    expect(waited).toBeLessThan(15_000);
    expect(outcome.output).toContain("parent ");
    expect(outcome.output).toMatch(/timed out after 1500 ms/u);

    const parent = pidOf(outcome.output, "parent");
    const grandchild = pidOf(outcome.output, "grandchild");
    expect(await goneWithin(parent, 5_000), "the process it started is gone").toBe(true);
    expect(await goneWithin(grandchild, 5_000), "the process that one started is gone").toBe(true);
  }, 30_000);
});
