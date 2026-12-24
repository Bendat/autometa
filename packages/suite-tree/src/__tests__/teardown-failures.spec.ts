import { clearRunIdentity, clearSecrets, registerSecrets, setRunIdentity } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, resetRegistry } from "../index";
import { teardownFailuresOf } from "../internal";
import { endEpoch, epochOf } from "../fixture-runtime";
import { resetUniqueValues } from "../unique-values";
import { runAsVirtualUser } from "../virtual-user";
import { runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What a load is told of a tear-down that failed (performance-mode PF15): beside the error, which fixture or hook, and at
 * which scope, so the load can say it and count it over its virtual users and workers.
 */
const FEATURE = `Feature: Cafe
  Scenario: Order
    Given Maya orders
`;

const run = (root: unknown): Promise<string[]> => runFeature(root, FEATURE, root, undefined, { keepWorker: true });
const iterate = (user: string, root: unknown): Promise<string[]> => runAsVirtualUser(user, () => run(root));

/** What ending the process's scopes threw. */
const ended = async (): Promise<unknown> => {
  try {
    await endEpoch(epochOf());
  } catch (error) {
    return error;
  }
  throw new Error("nothing failed at the end");
};

beforeEach(() => {
  resetRegistry();
  resetUniqueValues();
  setRunIdentity({ id: "run0teardown", worker: 1 });
});
afterEach(async () => {
  clearSecrets();
  clearRunIdentity();
  await endEpoch(epochOf()).catch(() => undefined);
});

const fail = (message: string) => () => {
  throw new Error(message);
};

/** A suite whose step reads fixtures whose cleanups throw. */
const cafe = (fixtures: (scoped: any) => object, read: readonly string[]) => {
  const root = defineSuite({ fixtures: ({ fixture }: any) => fixtures(fixture) } as never);
  root.Given("Maya orders", ({ app }: any) => void read.map((name) => app[name]));
  return root;
};

describe("teardownFailuresOf", () => {
  it("names a worker fixture and a vu fixture, each user's apart", async () => {
    const root = cafe(
      (scoped) => ({
        till: scoped(({ cleanup }: any) => cleanup.add("lock it", fail("the till is stuck")), { scope: "worker" }),
        session: scoped(({ cleanup }: any) => cleanup.add("sign out", fail("busy")), { scope: "vu" }),
      }),
      ["till", "session"]
    );
    await iterate("1", root);
    await iterate("2", root);
    expect(teardownFailuresOf(await ended(), "afterAll")).toEqual([
      { kind: "fixture", name: "session", scope: "vu", error: 'cleanup "sign out" failed: busy', virtualUser: "1" },
      { kind: "fixture", name: "session", scope: "vu", error: 'cleanup "sign out" failed: busy', virtualUser: "2" },
      { kind: "fixture", name: "till", scope: "worker", error: 'cleanup "lock it" failed: the till is stuck' },
    ]);
  });

  it("counts one user once however many of a fixture's cleanups say the same", async () => {
    const root = cafe(
      (scoped) => ({
        session: scoped(
          ({ cleanup }: any) => {
            cleanup.add("sign out", fail("busy"));
            cleanup.add("sign out", fail("busy"));
          },
          { scope: "vu" }
        ),
      }),
      ["session"]
    );
    await iterate("1", root);
    expect(teardownFailuresOf(await ended(), "afterAll")).toHaveLength(1);
  });

  it("names an AfterAll hook, by its own name when it has one", async () => {
    const root = cafe(() => ({}), []);
    root.AfterAll(fail("the board would not wipe"));
    root.AfterAll({ name: "close the till" }, fail("the till is stuck"));
    await run(root);
    expect(teardownFailuresOf(await ended(), "afterAll")).toEqual(
      expect.arrayContaining([
        { kind: "hook", name: "AfterAll", error: "the board would not wipe", hook: "afterAll" },
        { kind: "hook", name: "close the till", error: "the till is stuck", hook: "afterAll" },
      ])
    );
  });

  it("says which kind of hook failed, whatever its name", async () => {
    const root = cafe(() => ({}), []);
    root.AfterRun(fail("the lights stayed on"));
    root.AfterRun({ name: "lock up" }, fail("the door is open"));
    await run(root);
    expect(teardownFailuresOf(await ended(), "afterAll")).toEqual(
      expect.arrayContaining([
        { kind: "hook", name: "AfterRun", error: "the lights stayed on", hook: "afterRun" },
        { kind: "hook", name: "lock up", error: "the door is open", hook: "afterRun" },
      ])
    );
  });

  it("names a feature's and a run's fixtures as fixtures of those scopes", async () => {
    const root = cafe(
      (scoped) => ({
        menu: scoped(({ cleanup }: any) => cleanup.add("wipe", fail("wet paint")), { scope: "feature" }),
        oven: scoped(({ cleanup }: any) => (cleanup.add("cool", fail("too hot")), 180), { scope: "run" }),
      }),
      ["menu", "oven"]
    );
    const failures = await run(root);
    expect(failures.join("\n")).toContain('cleanup "fixture "menu"" failed');
    expect(teardownFailuresOf(await ended(), "afterAll")).toEqual([
      { kind: "fixture", name: "oven", scope: "run", error: 'cleanup "cool" failed: too hot' },
    ]);
  });

  it("says an error it knows nothing of under the hook it was asked for", () => {
    expect(teardownFailuresOf(new Error("gone"), "afterFeature")).toEqual([{ kind: "hook", name: "AfterFeature", hook: "afterFeature", error: "gone" }]);
    expect(teardownFailuresOf("gone", "afterRule")).toEqual([{ kind: "hook", name: "AfterRule", hook: "afterRule", error: "gone" }]);
    // What a host combined is taken apart again.
    const combined = Object.assign(new Error("2 things failed"), { cause: [new Error("one"), new Error("two")] });
    expect(teardownFailuresOf(combined, "afterAll")).toEqual([{ kind: "hook", name: "AfterAll", hook: "afterAll", error: "2 things failed" }]);
  });

  it("keeps what it knows when a secret is masked in the error", async () => {
    registerSecrets({ TILL_TOKEN: "maya-till-token-77310" });
    const root = cafe(
      (scoped) => ({ session: scoped(({ cleanup }: any) => cleanup.add("sign out", fail("refused maya-till-token-77310")), { scope: "vu" }) }),
      ["session"]
    );
    await iterate("1", root);
    const [failure] = teardownFailuresOf(await ended(), "afterAll");
    expect(failure).toMatchObject({ kind: "fixture", name: "session", scope: "vu" });
    expect(failure?.error).not.toContain("maya-till-token-77310");
  });
});
