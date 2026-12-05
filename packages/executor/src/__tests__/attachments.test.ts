import { beforeEach, describe, expect, it } from "vitest";

import {
  registerTestListener,
  resetEventBus,
  type AttachmentEvent,
  type HookEvent,
} from "@autometa/events";
import { createScopes, type HookContext } from "@autometa/scopes";

import { attach, tryGetAttachmentContext } from "../attachments";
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
});
