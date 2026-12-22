import { describe, expect, it } from "vitest";
import { forgetRewrittenMap, INLINE_MAP, keepRewrittenMap, originalPosition } from "../rewritten-maps";

/** Line 1 of what ran is line 3 of what the author wrote, at the same column. */
const MAP = { version: 3, sources: ["steps.ts"], names: [], mappings: "AAEA" };

const withMap = (payload: string) =>
  `code();\n//# ${INLINE_MAP}charset=utf-8;base64,${Buffer.from(payload).toString("base64")}`;

describe("the source maps of rewritten files", () => {
  it("gives the position the author wrote, until the file is forgotten", () => {
    keepRewrittenMap("/cafe/kept.ts", withMap(JSON.stringify(MAP)));
    expect(originalPosition("/cafe/kept.ts", 1)).toEqual({ line: 3, column: 1 });

    forgetRewrittenMap("/cafe/kept.ts");
    expect(originalPosition("/cafe/kept.ts", 1)).toBeUndefined();
  });

  it.each([
    ["no inline map", "code();"],
    ["a map that is not base64", `code();\n//# ${INLINE_MAP}charset=utf-8,{}`],
    ["a map that is not JSON", withMap("not json")],
    ["a map that is not an object", withMap("7")],
  ])("leaves the lines of a file with %s as they are", (_name, code) => {
    keepRewrittenMap("/cafe/plain.ts", code);

    expect(originalPosition("/cafe/plain.ts", 1)).toBeUndefined();
  });

  it("has no position where the map has none", () => {
    keepRewrittenMap("/cafe/empty.ts", withMap(JSON.stringify({ ...MAP, mappings: "" })));

    expect(originalPosition("/cafe/empty.ts", 1)).toBeUndefined();
  });
});
