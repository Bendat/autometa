import { describe, expect, it } from "vitest";

import type { HTTP } from "../http";
import { httpClient } from "../runner";

describe("a vu-scoped HTTP client", () => {
  it("names the virtual user, not the scope's keyword, once it has ended", async () => {
    const cleanups: (() => unknown)[] = [];
    const definition = httpClient({ baseUrl: "http://127.0.0.1:9" }, { scope: "vu" });
    const client = definition.factory({ cleanup: { add: (_: string, fn: () => unknown) => void cleanups.push(fn) } } as never) as HTTP;
    for (const cleanup of cleanups) await cleanup();
    await expect(client.get()).rejects.toThrow(/The virtual user this HTTP client belongs to has ended/u);
  });
});
