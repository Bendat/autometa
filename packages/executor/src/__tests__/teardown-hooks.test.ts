import { beforeEach, describe, expect, it } from "vitest";

import { resetEventBus } from "@autometa/events";
import { createScopes, type HookContext } from "@autometa/scopes";

import { runFirstScenario } from "./lifecycle-fixtures";

const causesOf = (error: unknown): Error[] =>
  ((error as { cause?: unknown }).cause as Error[] | undefined) ?? [];

const capture = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("teardown hook failures", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("runs every After hook even when an earlier one throws", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("first");
        throw new Error("first failed");
      })
      .order(2);
    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("second");
      })
      .order(1);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(runFirstScenario(scopes));

    expect(calls).toEqual(["first", "second"]);
    expect((error as Error).message).toBe("first failed");
  });

  it("aggregates errors from multiple failing After hooks", async () => {
    const scopes = createScopes<unknown>();

    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        throw new Error("cleanup one");
      })
      .order(2);
    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        throw new Error("cleanup two");
      })
      .order(1);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(runFirstScenario(scopes));

    expect(error).toBeInstanceOf(Error);
    const messages = causesOf(error).map((entry) => entry.message);
    expect(messages).toEqual(["cleanup one", "cleanup two"]);
  });

  it("still runs After hooks after a failing step and reports both errors", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("after one");
        throw new Error("after failed");
      })
      .order(2);
    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("after two");
      })
      .order(1);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(
      runFirstScenario(scopes, [], async () => {
        throw new Error("scenario failed");
      })
    );

    expect(calls).toEqual(["after one", "after two"]);
    const messages = causesOf(error).map((entry) => entry.message);
    expect(messages).toEqual(["scenario failed", "after failed"]);
  });

  it("keeps Before hooks fail-fast", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes
      .beforeScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("before one");
        throw new Error("before failed");
      })
      .order(1);
    scopes
      .beforeScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("before two");
      })
      .order(2);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(runFirstScenario(scopes));

    expect(calls).toEqual(["before one"]);
    expect((error as Error).message).toBe("before failed");
  });
});
