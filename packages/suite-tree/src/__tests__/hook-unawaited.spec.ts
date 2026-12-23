import { runHookScope } from "@autometa/executor/internal";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import { chainOf, runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** An assertion a hook does not await fails the hook (AM5001), the hooks the tree runs itself included. */

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

const FEATURE = `Feature: Cafe
  Scenario: a
    Given a step
`;

const forgetful = ({ ensure }: any): void => {
  void ensure(Promise.resolve(1)).resolves.toBe(2);
};

/** What the run reported, with what the hooks that end the process threw. */
const run = async (root: unknown): Promise<string[]> => {
  const failures = await runFeature(root, FEATURE);
  try {
    await endEpoch(epochOf());
  } catch (error) {
    failures.push((error as Error).message);
  }
  return failures;
};

describe("an un-awaited assertion in a hook of the tree", () => {
  it.each(["BeforeRun", "BeforeAll", "BeforeFeature", "Before", "BeforeStep"] as const)(
    "fails what a %s hook was setting up",
    async (hook) => {
      const root = defineSuite({});
      (root as any)[hook](forgetful);
      root.Given("a step", () => undefined);

      const failures = await run(root);

      expect(failures.join("\n")).toContain("AM5001: un-awaited assertion 'resolves.toBe'");
      expect(failures.join("\n")).toContain("add `await` before it (or return it from the hook)");
    }
  );

  it.each(["AfterStep", "After", "AfterFeature", "AfterAll", "AfterRun"] as const)("fails an %s hook", async (hook) => {
    const root = defineSuite({});
    (root as any)[hook](forgetful);
    root.Given("a step", () => undefined);

    const failures = await run(root);

    expect(failures.join("\n")).toContain("AM5001: un-awaited assertion 'resolves.toBe'");
  });

  it("is found in a soft node's hook too", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    root.BeforeAll(forgetful);
    root.Given("a step", () => undefined);

    expect((await run(root)).join("\n")).toContain("AM5001");
  });
});

describe("an un-awaited assertion in what a hook left to clean up", () => {
  it.each(["Before", "BeforeFeature", "BeforeRule", "BeforeAll", "BeforeRun"] as const)(
    "fails the run when a %s hook's cleanup forgets",
    async (hook) => {
      const root = defineSuite({});
      (root as any)[hook](({ cleanup, ensure }: any) => {
        cleanup.add("check the order", () => forgetful({ ensure }));
      });
      root.Given("a step", () => undefined);

      const failures = await runFeature(root, "Feature: Cafe\n  Rule: r\n    Scenario: a\n      Given a step\n");
      try {
        await endEpoch(epochOf());
      } catch (error) {
        failures.push((error as Error).message);
      }

      expect(failures.join("\n")).toContain("AM5001: un-awaited assertion 'resolves.toBe'");
    }
  );
});

describe("a hook that overran the time limit the tree keeps", () => {
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const failure = async (promise: unknown): Promise<any> => {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error("expected a failure");
  };
  const handlerOf = (root: unknown) => {
    const meta = readNode(root) as NodeMeta;
    const registrations = getRegistry().registrations;
    const built = createTreeEnvironment({
      feature: { name: "Feature", tags: [], uri: "features/test.feature" },
      node: meta.path,
      chain: chainOf(meta),
      steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
      hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
    }) as unknown as { readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[] };
    return () => built.hooks[0]?.handler({ world: {} });
  };

  it.each(["Before", "BeforeAll"] as const)(
    "fails a %s hook with the timeout, and what it forgot to await as the cause",
    async (hook) => {
      const root = defineSuite({});
      (root as any)[hook]({ timeout: 20 }, async ({ ensure }: any) => {
        void ensure(Promise.resolve(1)).resolves.toBe(2);
        await sleep(200);
      });
      const handler = handlerOf(root);

      // The executor gives a hook it runs a scope; a process hook has the one the tree gives it.
      const error = await failure(hook === "Before" ? runHookScope(async () => await handler()) : handler());

      expect(error.name).toBe("ExecutionTimeoutError");
      expect(error.message).toContain(`${hook} hook (`);
      expect(error.cause).toMatchObject({ code: "AM5001" });
    }
  );
});
