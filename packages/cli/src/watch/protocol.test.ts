import { describe, expect, it } from "vitest";

import { keyOf } from "./keys";
import { WATCH_ENV, encodeWatchRequest, readWatchRequest } from "./protocol";

describe("the request in the environment", () => {
  it("is read back as it was written", () => {
    const request = { changed: { files: ["src/a.ts"], deleted: [] }, features: ["f.feature"] };
    expect(readWatchRequest({ [WATCH_ENV]: encodeWatchRequest(request) })).toEqual(request);
  });

  it("is absent for a run nobody started: the variable is not set, or is empty", () => {
    expect(readWatchRequest({})).toBeUndefined();
    expect(readWatchRequest({ [WATCH_ENV]: "" })).toBeUndefined();
  });

  it("asks for everything when the variable is not JSON", () => {
    expect(readWatchRequest({ [WATCH_ENV]: "{nope" })).toEqual({ all: true });
  });

  it("asks for everything instead of a list the environment cannot hold", () => {
    const files = Array.from({ length: 5000 }, (_, index) => `src/generated/file-${index}.ts`);
    expect(JSON.parse(encodeWatchRequest({ changed: { files, deleted: [] } }))).toEqual({ all: true });
  });
});

describe("keys", () => {
  it("are a, f, q, Enter and Ctrl-C, in either case", () => {
    expect(keyOf("a")).toBe("a");
    expect(keyOf("A")).toBe("a");
    expect(keyOf("f")).toBe("f");
    expect(keyOf("q")).toBe("q");
    expect(keyOf("\r")).toBe("enter");
    expect(keyOf("\n")).toBe("enter");
    expect(keyOf("\u0003")).toBe("interrupt");
  });

  it("are nothing else", () => {
    expect(keyOf("x")).toBeUndefined();
    expect(keyOf(" ")).toBeUndefined();
  });
});
