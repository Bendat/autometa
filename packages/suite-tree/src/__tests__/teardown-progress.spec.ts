import { clearRunIdentity, setRunIdentity } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, resetRegistry } from "../index";
import { inTeardownOf, watchTeardown } from "../internal";
import { endEpoch, epochOf } from "../fixture-runtime";
import { resetUniqueValues } from "../unique-values";
import { runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What a load's tear-down is inside when its grace runs out (D-228): the fixture or hook running, which the load names
 * in its timeout. Only the tear-down being watched is seen.
 */
const FEATURE = `Feature: Cafe
  Scenario: Order
    Given Maya orders
`;

const never = (): Promise<never> => new Promise<never>(() => undefined);

/** Work that does not end until `release`: a tear-down left hanging would hold the process's scopes for the next test. */
const held = () => {
  let release: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (release = resolve));
  return { work: () => until, release: () => release() };
};
/** Turns of the event loop until the watch sees something, at most 500. */
const turns = async (watch?: { current(): unknown }): Promise<void> => {
  for (let turn = 0; turn < 500 && watch?.current() === undefined; turn += 1) {
    // eslint-disable-next-line no-await-in-loop -- one turn at a time
    await new Promise((resolve) => setImmediate(resolve));
  }
};

beforeEach(() => {
  resetRegistry();
  resetUniqueValues();
  setRunIdentity({ id: "run0progress", worker: 1 });
});
afterEach(() => {
  clearRunIdentity();
});

describe("what a tear-down is inside", () => {
  it("is the innermost fixture or hook running, and nothing once each is over", async () => {
    const watch = watchTeardown();
    const seen: unknown[] = [];
    await watch.run(() =>
      inTeardownOf({ kind: "hook", name: "close up" }, async () => {
        await inTeardownOf({ kind: "fixture", name: "db" }, () => void seen.push(watch.current()));
        seen.push(watch.current());
      })
    );
    seen.push(watch.current());
    expect(seen).toEqual([{ kind: "fixture", name: "db" }, { kind: "hook", name: "close up" }, undefined]);
  });

  it("is seen only by the watch whose tear-down it is", async () => {
    const watch = watchTeardown();
    const other = watchTeardown();
    void watch.run(() => inTeardownOf({ kind: "fixture", name: "db" }, never));
    await inTeardownOf({ kind: "hook", name: "unwatched" }, () => undefined);
    await turns(watch);
    expect(watch.current()).toEqual({ kind: "fixture", name: "db" });
    expect(other.current()).toBeUndefined();
  });

  describe("as the process's scopes end", () => {
    const run = (root: unknown): Promise<string[]> => runFeature(root, FEATURE, root, undefined, { keepWorker: true });

    it("names a worker fixture whose cleanup never ends", async () => {
      const hang = held();
      const root = defineSuite({
        fixtures: ({ fixture }: any) => ({ till: fixture(({ cleanup }: any) => cleanup.add("lock it", hang.work), { scope: "worker" }) }),
      } as never);
      root.Given("Maya orders", ({ app }: any) => void app.till);
      await run(root);
      const watch = watchTeardown();
      const ending = watch.run(() => endEpoch(epochOf()));
      await turns(watch);
      expect(watch.current()).toEqual({ kind: "fixture", name: "till" });
      hang.release();
      await ending;
      expect(watch.current()).toBeUndefined();
    });

    it("names a feature's end hook that never ends", async () => {
      const hang = held();
      const root = defineSuite({} as never);
      root.Given("Maya orders", () => undefined);
      root.AfterFeature({ name: "wipe the tables" }, hang.work);
      const watch = watchTeardown();
      const running = watch.run(() => run(root));
      await turns(watch);
      expect(watch.current()).toEqual({ kind: "hook", name: "wipe the tables" });
      hang.release();
      await running;
      await endEpoch(epochOf());
    });

    it("names an AfterAll hook that never ends, by its own name or its kind's", async () => {
      for (const [options, name] of [[{ name: "close the till" }, "close the till"], [{}, "AfterAll"]] as const) {
        resetRegistry();
        const root = defineSuite({} as never);
        root.Given("Maya orders", () => undefined);
        const hang = held();
        root.AfterAll(options, hang.work);
        // eslint-disable-next-line no-await-in-loop -- one suite after the other
        await run(root);
        const watch = watchTeardown();
        const ending = watch.run(() => endEpoch(epochOf()));
        // eslint-disable-next-line no-await-in-loop
        await turns(watch);
        expect(watch.current()).toEqual({ kind: "hook", name });
        hang.release();
        // eslint-disable-next-line no-await-in-loop
        await ending;
      }
    });
  });
});
