import { describe, expect, it } from "vitest";

import { EventDispatcher } from "../dispatcher.js";
import { EventEmitter } from "../emitter.js";
import { registerTestListener } from "../listener.js";
import type { AttachmentEvent } from "../types.js";

describe("attachment events", () => {
  it("reach onAttachment with the scope of what was running", async () => {
    const dispatcher = new EventDispatcher();
    const emitter = new EventEmitter(dispatcher, { createId: () => "id-1", now: () => 1000 });
    const seen: Array<{ event: AttachmentEvent; scope: string }> = [];
    registerTestListener(
      { onAttachment: ({ event, currentScope }) => void seen.push({ event, scope: currentScope }) },
      { dispatcher }
    );

    await emitter.attachmentAdded({ body: "plain", encoding: "identity", mediaType: "text/plain" });
    await emitter.attachmentAdded({
      body: "aGk=",
      encoding: "base64",
      mediaType: "image/png",
      name: "screenshot",
      fileName: "page.png",
      step: { id: "step-1" } as never,
    });
    await emitter.attachmentAdded({
      body: "{}",
      encoding: "identity",
      mediaType: "application/json",
      hook: { kind: "beforeScenario" },
    });

    expect(seen.map((entry) => entry.scope)).toEqual(["scenario", "step", "hook"]);
    expect(seen[0]?.event).toEqual({
      type: "attachment",
      body: "plain",
      encoding: "identity",
      mediaType: "text/plain",
      id: "id-1",
      timestamp: 1000,
    });
    expect(seen[1]?.event).toMatchObject({ name: "screenshot", fileName: "page.png" });
  });
});
