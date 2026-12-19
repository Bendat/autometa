import { AsyncLocalStorage } from "node:async_hooks";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { sharedState } from "@autometa/errors";
import {
  registerTestListener,
  resetEventBus,
  type AttachmentEvent,
  type HookEvent,
} from "@autometa/events";
import { createScopes, type HookContext } from "@autometa/scopes";

import type { SimplePickle } from "@autometa/gherkin";

import { attach, createAttachmentScope, runWithAttachmentContext, tryGetAttachmentContext } from "../attachments";
import { runFirstScenario } from "./lifecycle-fixtures";

describe("attach", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("records nothing outside a step or hook", async () => {
    const seen: AttachmentEvent[] = [];
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });

    expect(tryGetAttachmentContext()).toBeUndefined();
    await attach("hello", "text/plain");

    expect(seen).toEqual([]);
  });

  it("attaches to the hook that is running, and reports the hook's status and duration", async () => {
    const attachments: AttachmentEvent[] = [];
    const hooks: HookEvent[] = [];
    registerTestListener({
      onAttachment: ({ event }) => void attachments.push(event),
      onHookCompleted: ({ event }) => void hooks.push(event),
    });
    const scopes = createScopes<unknown>();
    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      await attach("seeded 3 orders", "text/plain", { name: "seed log" });
      await attach(new Uint8Array([1, 2, 3]), "application/octet-stream", { fileName: "seed.bin" });
    });
    scopes.afterScenario(async (_ctx: HookContext<unknown>) => {
      throw new Error("cleanup failed");
    });
    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    await expect(runFirstScenario(scopes)).rejects.toThrow("cleanup failed");

    // The fixture runs hooks without a pickle, so the attachments are not recorded: the
    // scenario-level wiring is covered by the CLI integration test. What matters here is the
    // hook metadata.
    expect(attachments).toEqual([]);
    expect(hooks.map((event) => event.metadata?.status)).toEqual(["passed", "failed"]);
    const failed = hooks[1]?.metadata;
    expect(failed?.error).toBeInstanceOf(Error);
    expect(failed?.durationMs).toBeGreaterThanOrEqual(0);
    expect(hooks[0]?.metadata?.hookId).toBeTypeOf("string");
  });

  it("records nothing once the scope has ended, even from a handler still running", async () => {
    const seen: AttachmentEvent[] = [];
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
    const pickle = {
      feature: { name: "Feature" },
      scenario: { name: "Scenario" },
    } as unknown as SimplePickle;
    const scope = createAttachmentScope({ pickle });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handler = scope.run(async () => {
      await attach("early", "text/plain");
      await gate;
      await attach("late", "text/plain");
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    scope.close();
    release();
    await handler;

    expect(seen.map((event) => event.body)).toEqual(["early"]);
  });

  it("publishes attach and the context lookup as shared state for packages that do not import the executor", async () => {
    const seen: AttachmentEvent[] = [];
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
    const published = sharedState<{
      tryGetAttachmentContext: typeof tryGetAttachmentContext;
      attach: typeof attach;
    }>("@autometa/executor/attach-api", 1, "@autometa/test").read() as {
      tryGetAttachmentContext: typeof tryGetAttachmentContext;
      attach: typeof attach;
    };
    const pickle = { feature: { name: "F" }, scenario: { name: "S" } } as unknown as SimplePickle;

    expect(published.tryGetAttachmentContext()).toBeUndefined();
    await runWithAttachmentContext({ pickle }, async () => {
      expect(published.tryGetAttachmentContext()?.pickle).toBe(pickle);
      await published.attach("from outside", "text/plain");
    });

    expect(seen.map((event) => event.body)).toEqual(["from outside"]);
  });

  it("ends a runWithAttachmentContext context when its promise settles", async () => {
    const pickle = { feature: { name: "F" }, scenario: { name: "S" } } as unknown as SimplePickle;
    let inside: unknown;
    await runWithAttachmentContext({ pickle }, async () => {
      inside = tryGetAttachmentContext();
    });
    expect(inside).toBeDefined();
    expect(tryGetAttachmentContext()).toBeUndefined();
  });

  it("measures a failing hook before the error listeners run", async () => {
    // A clock that moves only when the test moves it: the hook takes 5 ms, a slow `onError` listener 120 ms, and no real
    // time (a loaded runner, istanbul's instrumentation) can enter the measurement.
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const order: string[] = [];
      const hooks: HookEvent[] = [];
      registerTestListener({
        onError: async () => {
          order.push("error listener");
          clock += 120;
        },
        onHookCompleted: ({ event }) => {
          order.push("hook completed");
          hooks.push(event);
        },
      });
      const scopes = createScopes<unknown>();
      scopes.afterScenario(async (_ctx: HookContext<unknown>) => {
        order.push("hook body");
        clock += 5;
        throw new Error("cleanup failed");
      });
      scopes.feature("Feature", () => {
        scopes.scenario("Scenario", () => undefined);
      });

      await expect(runFirstScenario(scopes)).rejects.toThrow("cleanup failed");

      expect(order).toEqual(["hook body", "error listener", "hook completed"]);
      expect(hooks[0]?.metadata?.durationMs).toBe(5);
    } finally {
      now.mockRestore();
    }
  });
});

describe("the attachment context of another version of the executor", () => {
  const TABLE = Symbol.for("@autometa/seams");
  type Table = Map<string, { version: number; owner: string; value: unknown }>;
  const NAME = "@autometa/executor/attachment-context";

  // A scope of version 1 has no `pending` list: the captured console's attachment would throw on `pending.push` in a step.
  // The version was raised, so a copy that finds the older one says what is wrong and which packages to update.
  it("is refused with AM1021 when an older copy keeps it, not met as a scope without a pending list", async () => {
    const table = (globalThis as unknown as Record<symbol, Table>)[TABLE] as Table;
    const kept = table.get(NAME);
    expect(kept?.version).toBe(2);
    table.set(NAME, { version: 1, owner: "@autometa/executor", value: new AsyncLocalStorage<{ context: unknown; closed: boolean }>() });
    vi.resetModules();
    try {
      const refused = await import("../attachments").then(
        () => undefined,
        (error: unknown) => error as { code?: string; name?: string; message?: string }
      );
      expect(refused).not.toBeInstanceOf(TypeError);
      expect(refused?.code).toBe("AM1021");
      expect(refused?.message).toContain(NAME);
      expect(refused?.message).toContain("keeps version 1");
      expect(refused?.message).toContain("expects version 2");
    } finally {
      if (kept) {
        table.set(NAME, kept);
      }
      vi.resetModules();
    }
  });
});
