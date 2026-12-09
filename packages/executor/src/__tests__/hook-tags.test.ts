import { beforeEach, describe, expect, it } from "vitest";

import { resetEventBus } from "@autometa/events";
import { createExecutionAdapter, createScopes, type HookContext } from "@autometa/scopes";

import { hookMatchesTags } from "../hook-tags";
import { ScopeLifecycle } from "../scope-lifecycle";
import type { ExecutorRuntime } from "../types";
import { runFirstScenario } from "./lifecycle-fixtures";

const hookWith = (tags: readonly string[]) =>
  ({ options: { tags, mode: "default" } }) as Parameters<typeof hookMatchesTags>[0];

describe("hookMatchesTags", () => {
  it("matches when the hook has no tags", () => {
    expect(hookMatchesTags(hookWith([]), [])).toBe(true);
    expect(hookMatchesTags(hookWith([]), ["@x"])).toBe(true);
  });

  it("ignores blank entries", () => {
    expect(hookMatchesTags(hookWith(["", "  "]), [])).toBe(true);
  });

  it("treats each entry as a tag expression", () => {
    const hook = hookWith(["@a and not @b"]);
    expect(hookMatchesTags(hook, ["@a"])).toBe(true);
    expect(hookMatchesTags(hook, ["@a", "@b"])).toBe(false);
    expect(hookMatchesTags(hook, [])).toBe(false);
  });

  it("matches when any entry matches", () => {
    const hook = hookWith(["@a", "@b and @c"]);
    expect(hookMatchesTags(hook, ["@a"])).toBe(true);
    expect(hookMatchesTags(hook, ["@b", "@c"])).toBe(true);
    expect(hookMatchesTags(hook, ["@b"])).toBe(false);
  });
});

describe("tag-filtered hooks", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("only runs scenario hooks whose tags match the effective tags", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      calls.push("untagged");
    });
    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      calls.push("@seed");
    }, { tags: ["@seed"] });
    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      calls.push("@seed and not @slow");
    }, { tags: ["@seed and not @slow"] });
    scopes.afterScenario(async (_ctx: HookContext<unknown>) => {
      calls.push("after @cleanup");
    }, { tags: ["@cleanup"] });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    await runFirstScenario(scopes, ["@seed", "@slow"]);
    expect([...calls].sort()).toEqual(["@seed", "untagged"]);

    calls.length = 0;
    await runFirstScenario(scopes, ["@seed", "@cleanup"]);
    expect([...calls].sort()).toEqual(
      ["@seed", "@seed and not @slow", "after @cleanup", "untagged"].sort()
    );

    calls.length = 0;
    await runFirstScenario(scopes, []);
    expect(calls).toEqual(["untagged"]);
  });

  it("supports the .tags() modifier on a hook registration", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes
      .beforeScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("tagged");
      })
      .tags("@a", ["@b"]);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    await runFirstScenario(scopes, ["@b"]);
    expect(calls).toEqual(["tagged"]);

    calls.length = 0;
    await runFirstScenario(scopes, ["@c"]);
    expect(calls).toEqual([]);
  });

  it("matches feature level hooks against that scope's tags", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeFeature(async (_ctx: HookContext<unknown>) => {
      calls.push("@seed");
    }, { tags: ["@seed"] });
    scopes.beforeFeature(async (_ctx: HookContext<unknown>) => {
      calls.push("@other");
    }, { tags: ["@other"] });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const adapter = createExecutionAdapter(scopes.plan(), {
      worldFactory: async () => ({}),
    });
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const lifecycle = new ScopeLifecycle(adapter, {
      scopeTags: new Map([[summary.feature.id, ["@seed"]]]),
    });

    const beforeAll: Array<() => Promise<void> | void> = [];
    const runtime = {
      beforeAll: (handler: () => Promise<void> | void) => beforeAll.push(handler),
      afterAll: () => undefined,
    } as unknown as ExecutorRuntime;

    lifecycle.configurePersistentScope(summary.feature, runtime);
    for (const handler of beforeAll) {
      await handler();
    }

    expect(calls).toEqual(["@seed"]);
  });
  it("matches rule level hooks against the rule's tags and its feature's, and tells the hook which they are", async () => {
    const calls: string[] = [];
    const told: unknown[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeRule(async (ctx: HookContext<unknown>) => {
      calls.push("@feature");
      told.push(ctx.metadata?.targetScope);
    }, { tags: ["@feature"] });
    scopes.beforeRule(async (_ctx: HookContext<unknown>) => {
      calls.push("@other");
    }, { tags: ["@other"] });

    scopes.feature("Feature", () => {
      scopes.rule("Rule", () => {
        scopes.scenario("Scenario", () => undefined);
      });
    });

    const adapter = createExecutionAdapter(scopes.plan(), {
      worldFactory: async () => ({}),
    });
    const summary = adapter.listScenarios()[0];
    if (!summary?.rule) {
      throw new Error("Expected a scenario inside a rule");
    }
    const lifecycle = new ScopeLifecycle(adapter, {
      scopeTags: new Map([
        [summary.feature.id, ["@feature"]],
        [summary.rule.id, ["@rule"]],
      ]),
    });

    const beforeAll: Array<() => Promise<void> | void> = [];
    const runtime = {
      beforeAll: (handler: () => Promise<void> | void) => beforeAll.push(handler),
      afterAll: () => undefined,
    } as unknown as ExecutorRuntime;

    lifecycle.configurePersistentScope(summary.rule, runtime);
    for (const handler of beforeAll) {
      await handler();
    }

    expect(calls).toEqual(["@feature"]);
    expect(told).toEqual([
      { id: summary.rule.id, kind: "rule", name: "Rule", tags: ["@feature", "@rule"] },
    ]);
  });
});
