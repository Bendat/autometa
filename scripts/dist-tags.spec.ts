import { describe, expect, it } from "vitest";

import { DIST_TAG_RETRY_DELAYS_MS, parseDistTagList, readDistTags } from "./dist-tags.mjs";

type Spawn = Parameters<typeof readDistTags>[1];

const answering =
  (status: number, stdout: string, calls: string[][] = []): Spawn =>
  (command, args) => {
    calls.push([command, ...args]);
    return { status, stdout };
  };

describe("dist-tags", () => {
  it("parses the lines `npm dist-tag ls` prints", () => {
    expect(parseDistTagList("latest: 1.0.0-rc.0\nrc: 1.0.0-rc.0\n")).toEqual({
      latest: "1.0.0-rc.0",
      rc: "1.0.0-rc.0",
    });
    expect(parseDistTagList("")).toEqual({});
    expect(parseDistTagList("not a tag line\nnext: 2.0.0-beta.1")).toEqual({ next: "2.0.0-beta.1" });
  });

  it("reads tags from the registry's dist-tags endpoint, not the package's cached metadata", () => {
    const calls: string[][] = [];
    expect(readDistTags("@scope/pkg", answering(0, "latest: 1.2.3\nrc: 2.0.0-rc.1\n", calls))).toEqual({
      latest: "1.2.3",
      rc: "2.0.0-rc.1",
    });
    expect(calls).toEqual([["npm", "dist-tag", "ls", "@scope/pkg"]]);
  });

  it("answers undefined when the registry cannot say, so a caller retries", () => {
    expect(readDistTags("@scope/pkg", answering(1, ""))).toBeUndefined();
  });

  it("waits up to about eight minutes in all before reporting a tag as wrong", () => {
    const total = DIST_TAG_RETRY_DELAYS_MS.reduce((sum: number, ms: number) => sum + ms, 0);
    expect(total).toBeGreaterThanOrEqual(7 * 60_000);
    expect(total).toBeLessThanOrEqual(10 * 60_000);
  });
});
