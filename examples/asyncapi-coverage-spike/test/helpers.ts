import { readFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { sharedState } from "@autometa/errors";

import { readAsyncApi } from "../src/model";

export const fixture = (name: string) => {
  const text = readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
  return readAsyncApi(JSON.parse(text), text);
};

export const cafe = () => fixture("cafe-orders.asyncapi3.json");
export const loyalty = () => fixture("loyalty.asyncapi2.json");

/** A stand-in for the executor's attach API (D-114): an async context per step, and the attachments it got. */
export function fakeRun() {
  const api = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/examples-asyncapi-coverage-spike");
  const storage = new AsyncLocalStorage<{ pickle: { id: string }; attempt: object; step: { id: string; keyword: string; text: string } }>();
  const attached: { step: string; mediaType: string; record: Record<string, unknown> }[] = [];
  api.set({
    tryGetAttachmentContext: () => storage.getStore(),
    attach: async (body: string, mediaType: string) => {
      attached.push({ step: storage.getStore()?.step.id ?? "(none)", mediaType, record: JSON.parse(body) });
    },
  });
  const attempts = new Map<string, object>();
  const step = <T>(pickle: string, id: string, text: string, body: () => Promise<T>, keyword = "When ") => {
    const attempt = attempts.get(pickle) ?? {};
    attempts.set(pickle, attempt);
    return storage.run({ pickle: { id: pickle }, attempt, step: { id, keyword, text } }, body);
  };
  return { attached, step, clear: () => api.clear() };
}
