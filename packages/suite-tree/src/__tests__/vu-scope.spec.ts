import { clearRunIdentity, setRunIdentity } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, fixture, provide, resetRegistry } from "../index";
import { endEpoch, epochOf } from "../fixture-runtime";
import { resetUniqueValues } from "../unique-values";
import { currentVirtualUser, runAsVirtualUser } from "../virtual-user";
import { runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The `vu` scope (performance-mode PF15): one instance for each virtual user of a load, kept for that user's iterations
 * and torn down when the process's scopes end. With no virtual user, as on every run that is not a load, it is `worker`.
 * Each `runFeature` here is one iteration of a one-scenario feature.
 */

const FEATURE = `Feature: Cafe
  Scenario: Order
    Given Maya orders
`;

const TWICE = `Feature: Cafe
  Scenario: Order
    Given Maya orders
    And Maya orders
`;

const endWorker = (): Promise<void> => endEpoch(epochOf());

/** The feature run by a host whose worker goes on after it, as a load's does: the process's scopes stay open. */
const run = (root: unknown, text = FEATURE): Promise<string[]> => runFeature(root, text, root, undefined, { keepWorker: true });

beforeEach(() => {
  resetRegistry();
  resetUniqueValues();
  setRunIdentity({ id: "run0vuscope1", worker: 1 });
});
afterEach(async () => {
  clearRunIdentity();
  await endWorker().catch(() => undefined);
});

/** An iteration of the feature as the virtual user `user`; returns what failed in it. */
const iterate = (user: string, root: unknown, text = FEATURE): Promise<string[]> => runAsVirtualUser(user, () => run(root, text));

/** A café whose `session` is signed in by the factory and signed out by its cleanup. */
const cafe = (options: { readonly scope?: "vu" } = { scope: "vu" }) => {
  const log: string[] = [];
  const read: unknown[] = [];
  let signedIn = 0;
  const root = defineSuite({
    fixtures: ({ fixture: scoped }: any) => ({
      session: scoped(async ({ cleanup }: any) => {
        const id = (signedIn += 1);
        log.push(`sign in ${id}`);
        cleanup.add("sign out", () => log.push(`sign out ${id}`));
        return { id };
      }, options),
    }),
  } as never);
  root.Given("Maya orders", ({ app }: any) => {
    read.push(app.session.id);
  });
  return { root, log, read };
};

describe("in a load", () => {
  it("builds once for each virtual user, keeps it for its iterations, and gives two users two instances", async () => {
    const { root, log, read } = cafe();
    for (const user of ["1", "2", "1", "2", "1"]) expect(await iterate(user, root)).toEqual([]);
    expect(read).toEqual([1, 2, 1, 2, 1]);
    expect(log).toEqual(["sign in 1", "sign in 2"]);
    await endWorker();
    expect(log.slice(2).sort()).toEqual(["sign out 1", "sign out 2"]);
  });

  it("gives users that run at the same time an instance each, built once", async () => {
    const { root, log, read } = cafe();
    await Promise.all([iterate("1", root), iterate("2", root)]);
    await Promise.all([iterate("1", root), iterate("2", root)]);
    expect(log).toEqual(["sign in 1", "sign in 2"]);
    expect([...read].sort()).toEqual([1, 1, 2, 2]);
  });

  it("says which user is running, and nothing outside one", async () => {
    expect(currentVirtualUser()).toBeUndefined();
    expect(await runAsVirtualUser("cafe/3", () => currentVirtualUser())).toBe("cafe/3");
    expect(currentVirtualUser()).toBeUndefined();
  });

  it("fails the iteration a build fails in, and builds again in the user's next one", async () => {
    const log: string[] = [];
    let attempts = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(async ({ cleanup }: any) => {
          const id = (attempts += 1);
          cleanup.add("close the socket", () => log.push(`close ${id}`));
          if (id === 1) throw new Error("the till is closed");
          return { id };
        }, { scope: "vu" }),
      }),
    } as never);
    const read: unknown[] = [];
    root.Given("Maya orders", ({ app }: any) => {
      read.push(app.session.id);
    });
    const first = await iterate("1", root);
    expect(first.join("\n")).toContain('vu-scoped fixture "session"');
    expect(first.join("\n")).toContain("the till is closed");
    expect(log).toEqual([]);
    expect(await iterate("1", root)).toEqual([]);
    // What the failed build had opened is closed before the next one, not left open until the load ends.
    expect(log).toEqual(["close 1"]);
    expect(await iterate("1", root)).toEqual([]);
    expect(read).toEqual([2, 2]);
    await endWorker();
    expect(log).toEqual(["close 1", "close 2"]);
  });

  it("undoes what several failed builds had opened, the last first", async () => {
    const log: string[] = [];
    const root = defineSuite({
      fixtures: ({ fixture: scoped, layers }: any) =>
        layers(
          {
            session: scoped(({ cleanup }: any) => {
              cleanup.add("session", () => log.push("undo session"));
              throw new Error("no session");
            }, { scope: "vu" }),
          },
          {
            cart: scoped(({ cleanup, app }: any) => {
              cleanup.add("cart", () => log.push("undo cart"));
              return app.session;
            }, { scope: "vu" }),
          }
        ),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.cart);
    await iterate("1", root);
    await iterate("1", root);
    expect(log).toEqual(["undo cart", "undo session"]);
  });

  it("builds again after a factory that threw synchronously", async () => {
    let attempts = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(() => {
          if ((attempts += 1) === 1) throw new Error("no beans");
          return attempts;
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    expect(await iterate("1", root)).toHaveLength(1);
    expect(await iterate("1", root)).toEqual([]);
    expect(attempts).toBe(2);
  });

  it("builds once in the failing iteration, however many read it", async () => {
    let attempts = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(async () => {
          attempts += 1;
          throw new Error("the till is closed");
        }, { scope: "vu" }),
      }),
    } as never);
    const errors: string[] = [];
    root.Given("Maya orders", ({ app }: any) => void app.session);
    root.After(({ app }: any) => {
      try {
        void app.session;
      } catch (error) {
        errors.push((error as Error).message);
      }
    });
    await iterate("1", root);
    expect(attempts).toBe(1);
    expect(errors).toEqual([expect.stringContaining("the till is closed")]);
  });

  it("keeps one user's failed build from the others", async () => {
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(() => {
          if (currentVirtualUser() === "1") throw new Error("locked account");
          return true;
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    expect(await iterate("1", root)).toHaveLength(1);
    expect(await iterate("2", root)).toEqual([]);
  });

  it("builds a fixture that read a failed one again too", async () => {
    let attempts = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped, layers }: any) =>
        layers(
          {
            session: scoped(() => {
              if ((attempts += 1) === 1) throw new Error("no session");
              return "s";
            }, { scope: "vu" }),
          },
          { cart: scoped(({ app }: any) => `cart of ${app.session}`, { scope: "vu" }) }
        ),
    } as never);
    const read: string[] = [];
    root.Given("Maya orders", ({ app }: any) => void read.push(app.cart));
    expect(await iterate("1", root)).toHaveLength(1);
    expect(await iterate("1", root)).toEqual([]);
    expect(read).toEqual(["cart of s"]);
  });

  it("reads worker and run fixtures, built once for all users", async () => {
    let tills = 0;
    let cafes = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped, layers }: any) =>
        layers(
          {
            cafe: scoped(() => (cafes += 1), { scope: "run" }),
            till: scoped(() => (tills += 1), { scope: "worker" }),
          },
          { session: scoped(({ app }: any) => `${app.cafe}/${app.till}`, { scope: "vu" }) }
        ),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    expect(await iterate("1", root)).toEqual([]);
    expect(await iterate("2", root)).toEqual([]);
    expect([cafes, tills]).toEqual([1, 1]);
  });

  it("ends each user's fixtures before the AfterAll hooks and the worker fixtures, the last created first", async () => {
    const log: string[] = [];
    const root = defineSuite({
      fixtures: ({ fixture: scoped, layers }: any) =>
        layers(
          {
            till: scoped(({ cleanup }: any) => {
              cleanup.add("close the till", () => log.push("close the till"));
              return "till";
            }, { scope: "worker" }),
          },
          {
            session: scoped(({ cleanup, app }: any) => {
              void app.till;
              cleanup.add("sign out", () => log.push("sign out"));
              return "session";
            }, { scope: "vu" }),
          },
          {
            cart: scoped(({ cleanup, app }: any) => {
              void app.session;
              // A cleanup reads a ready fixture of its own user while the user's scope ends.
              cleanup.add("empty the cart", () => log.push(`empty the cart of ${app.session}`));
              return "cart";
            }, { scope: "vu" }),
          }
        ),
    } as never);
    root.AfterAll(() => void log.push("AfterAll"));
    root.Given("Maya orders", ({ app }: any) => void app.cart);
    expect(await iterate("1", root)).toEqual([]);
    await endWorker();
    expect(log).toEqual(["empty the cart of session", "sign out", "AfterAll", "close the till"]);
  });

  it("reports every user's teardown failures at the end, and still runs the rest", async () => {
    const log: string[] = [];
    let user = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        till: scoped(({ cleanup }: any) => {
          cleanup.add("close the till", () => log.push("close the till"));
          return "till";
        }, { scope: "worker" }),
        session: scoped(({ cleanup }: any) => {
          const id = (user += 1);
          cleanup.add(`sign out ${id}`, () => {
            throw new Error(`session ${id} is gone`);
          });
          return id;
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void [app.till, app.session]);
    await iterate("1", root);
    await iterate("2", root);
    const thrown = await endWorker().then(() => undefined, (error: Error) => error);
    expect(thrown?.message).toContain("session 1 is gone");
    expect(thrown?.message).toContain("session 2 is gone");
    expect(log).toEqual(["close the till"]);
  });

  it("reports at the end what failed while a failed build was undone", async () => {
    let attempts = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(({ cleanup }: any) => {
          cleanup.add("close the socket", () => {
            throw new Error("already closed");
          });
          if ((attempts += 1) === 1) throw new Error("no session");
          cleanup.add("nothing more", () => undefined);
          return true;
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    await iterate("1", root);
    expect(await iterate("1", root)).toEqual([]);
    const thrown = await endWorker().then(() => undefined, (error: Error) => error);
    expect(thrown?.message).toContain("already closed");
  });

  it("gives each user its own unique names, and keeps them", async () => {
    const seen: string[] = [];
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(({ unique }: any) => {
          seen.push(unique.id("account"), unique.id("account"));
          return true;
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    await iterate("1", root);
    await iterate("2", root);
    expect(seen[0]).toBe(seen[1]);
    expect(seen[2]).toBe(seen[3]);
    expect(seen[0]).not.toBe(seen[2]);
  });

  it("builds a provided class once for each user", async () => {
    let built = 0;
    class Session {
      static scope = "vu" as const;
      readonly id = (built += 1);
    }
    const root = defineSuite({ fixtures: () => ({ session: provide(Session) }) });
    root.Given("Maya orders", ({ app }) => void app.session.id);
    for (const user of ["1", "2", "1", "2"]) await iterate(user, root);
    expect(built).toBe(2);
  });

  it("keeps one instance through every step of an iteration", async () => {
    const { root, log, read } = cafe();
    expect(await iterate("1", root, TWICE)).toEqual([]);
    expect(read).toEqual([1, 1]);
    expect(log).toEqual(["sign in 1"]);
  });
});

describe("outside a load", () => {
  it("behaves as worker: one instance for the process, torn down when the worker ends", async () => {
    const { root, log, read } = cafe();
    expect(await run(root)).toEqual([]);
    expect(await run(root)).toEqual([]);
    expect(read).toEqual([1, 1]);
    expect(log).toEqual(["sign in 1"]);
    await endWorker();
    expect(log).toEqual(["sign in 1", "sign out 1"]);
  });

  it("keeps a failed build, as a worker fixture does", async () => {
    let attempts = 0;
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped(() => {
          attempts += 1;
          throw new Error("the till is closed");
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    expect(await run(root)).toHaveLength(1);
    expect(await run(root)).toHaveLength(1);
    expect(attempts).toBe(1);
  });

  it("is torn down with the worker's fixtures, the last created first", async () => {
    const log: string[] = [];
    const down = (name: string) => fixture(({ cleanup }) => {
      cleanup.add(name, () => log.push(name));
      return name;
    }, { scope: (name === "session" ? "vu" : "worker") as never });
    const root = defineSuite({ fixtures: () => ({ till: down("till"), session: down("session"), oven: down("oven") }) } as never);
    root.Given("Maya orders", ({ app }: any) => void [app.till, app.session, app.oven]);
    await run(root);
    await endWorker();
    expect(log).toEqual(["oven", "session", "till"]);
  });
});

describe("what may read a vu fixture", () => {
  const refused = async (reader: "worker" | "feature" | "run"): Promise<string> => {
    const root = defineSuite({
      fixtures: ({ fixture: scoped, layers }: any) =>
        layers({ session: scoped(() => "s", { scope: "vu" }) }, { wide: scoped(({ app }: any) => app.session, { scope: reader }) }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.wide);
    return (await iterate("1", root)).join("\n");
  };

  it.each(["worker", "run"] as const)("not a %s fixture, which lives longer than a user", async (scope) => {
    const message = await refused(scope);
    expect(message).toContain(`is ${scope}-scoped, and it read the fixture "session", which is vu-scoped`);
  });

  it("not a feature fixture, which every user shares", async () => {
    const message = await refused("feature");
    expect(message).toContain('is feature-scoped, and it read the fixture "session", which is vu-scoped');
    expect(message).toContain("every virtual user");
  });

  it.each(["feature", "scenario"] as const)("nor can it read a %s fixture", async (scope) => {
    const root = defineSuite({
      fixtures: ({ fixture: scoped, layers }: any) =>
        layers({ narrow: scoped(() => "n", { scope }) }, { session: scoped(({ app }: any) => app.narrow, { scope: "vu" }) }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    expect((await iterate("1", root)).join("\n")).toContain(
      `is vu-scoped, and it read the fixture "narrow", which is ${scope}-scoped`
    );
  });

  it("has no state and no feature on its factory's world", async () => {
    let seen: Record<string, unknown> = {};
    const root = defineSuite({
      fixtures: ({ fixture: scoped }: any) => ({
        session: scoped((world: any) => {
          seen = { feature: "feature" in world, scenario: "scenario" in world, unique: "unique" in world };
          return true;
        }, { scope: "vu" }),
      }),
    } as never);
    root.Given("Maya orders", ({ app }: any) => void app.session);
    await iterate("1", root);
    expect(seen).toEqual({ feature: false, scenario: false, unique: true });
  });
});
