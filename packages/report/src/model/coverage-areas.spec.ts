// Areas of a large spec: how its operations are grouped, how the groups rank, and the figures the
// Coverage tab reads off them. Plain data in, plain data out: no DOM.
import { describe, expect, it } from "vitest";

import {
  AREA_THRESHOLD,
  MAX_TAG_SHARE,
  MIN_TAGS,
  areasOf,
  chooseGrouping,
  figuresOf,
  gapWords,
  isLarge,
  methodChoices,
  methodFigures,
  orderOperations,
  pathArea,
  rankAreas,
  readsAndWrites,
  statusClasses,
  touchedFigure,
} from "./coverage-areas.js";
import type { CoverageDoc, OperationCoverage } from "./coverage.js";

let sequence = 0;
/** An operation; `seen` lists the declared statuses that were seen, `declared` all of them. */
function op(
  method: string,
  path: string,
  options: {
    tags?: string[];
    declared?: string[];
    seen?: string[];
    called?: boolean;
    exchanges?: number;
  } = {}
): OperationCoverage {
  const declared = options.declared ?? ["200"];
  const seen = options.seen ?? (options.called === false ? [] : declared);
  const called = options.called ?? seen.length > 0;
  sequence += 1;
  return {
    id: `op${sequence}`,
    method,
    path,
    tags: options.tags ?? [],
    deprecated: false,
    state: !called
      ? "not-hit"
      : declared.every((status) => seen.includes(status))
      ? "full"
      : "partial",
    exchanges: options.exchanges ?? (called ? 2 : 0),
    scenarios: called ? 1 : 0,
    statuses: declared.map((status) => ({
      status,
      covered: seen.includes(status),
      exchanges: seen.includes(status) ? 1 : 0,
      seen:
        seen.includes(status) && /^\d+$/.test(status) ? [Number(status)] : [],
    })),
    undeclaredStatuses: [],
  };
}

describe("isLarge", () => {
  const withOperations = (count: number): CoverageDoc =>
    ({
      operations: Array.from({ length: count }, (_, at) =>
        op("GET", `/p${at}`)
      ),
    } as unknown as CoverageDoc);

  it("is the threshold: a spec of fewer operations keeps the flat list", () => {
    expect(AREA_THRESHOLD).toBe(20);
    expect(isLarge(withOperations(AREA_THRESHOLD - 1))).toBe(false);
    expect(isLarge(withOperations(AREA_THRESHOLD))).toBe(true);
  });
});

describe("pathArea", () => {
  it.each([
    ["/lending/loans", "/lending/loans"],
    ["/lending/loans/{loanId}/renew", "/lending/loans"],
    ["/lending/loans/{loanId}", "/lending/loans"],
    ["/loans/{loanId}", "/loans"],
    ["/readers/me", "/readers/me"],
    ["/health", "/health"],
    ["/{tenant}/orders", "/{tenant}/orders"],
    ["/{id}", "/{id}"],
    ["/", "/"],
    ["", "/"],
  ])("%s is in %s", (path, area) => {
    expect(pathArea(path)).toBe(area);
  });
});

describe("chooseGrouping: when a spec's tags are meaningful", () => {
  const tagged = (counts: Record<string, number>, untagged = 0) => [
    ...Object.entries(counts).flatMap(([tag, count]) =>
      Array.from({ length: count }, (_, at) =>
        op("GET", `/${tag}/${at}`, { tags: [tag] })
      )
    ),
    ...Array.from({ length: untagged }, (_, at) => op("GET", `/loose/${at}`)),
  ];

  it("documents its rule as constants", () => {
    expect(MIN_TAGS).toBe(3);
    expect(MAX_TAG_SHARE).toBe(0.5);
  });

  it("groups by tag when there are enough tags and none holds more than half the operations", () => {
    expect(chooseGrouping(tagged({ a: 10, b: 10, c: 10 }))).toBe("tag");
  });

  it("allows a tag with exactly half the operations", () => {
    expect(chooseGrouping(tagged({ a: 10, b: 5, c: 5 }))).toBe("tag");
  });

  it("falls back to paths when one tag holds more than half (a catch-all tag on most operations)", () => {
    expect(chooseGrouping(tagged({ big: 11, b: 4, c: 4, d: 1 }))).toBe("path");
  });

  it("falls back to paths with fewer than three tags", () => {
    expect(chooseGrouping(tagged({ a: 10, b: 10 }))).toBe("path");
  });

  it("falls back to paths when half the operations or more carry no tag", () => {
    expect(chooseGrouping(tagged({ a: 4, b: 3, c: 3 }, 10))).toBe("path");
    expect(chooseGrouping(tagged({ a: 4, b: 4, c: 4 }, 3))).toBe("tag");
  });

  it("falls back to paths for a spec with no operations", () => {
    expect(chooseGrouping([])).toBe("path");
  });
});

describe("areasOf", () => {
  it("groups by path areas and says so", () => {
    const operations = [
      op("GET", "/books"),
      op("GET", "/books/{id}"),
      op("POST", "/books"),
      op("GET", "/authors/{id}/titles"),
    ];
    const { grouping, areas } = areasOf(operations);
    expect(grouping).toBe("path");
    expect(areas.map((area) => area.name).sort()).toEqual([
      "/authors",
      "/books",
    ]);
    expect(
      areas.find((area) => area.name === "/books")?.operations
    ).toHaveLength(3);
  });

  describe("by tag", () => {
    const operations = [
      op("GET", "/a", { tags: ["orders"] }),
      op("POST", "/a", { tags: ["orders", "billing"] }),
      op("GET", "/b", { tags: ["billing"] }),
      op("GET", "/c", { tags: ["users"] }),
      op("GET", "/d", { tags: ["users"] }),
      op("GET", "/e"),
    ];

    it("puts an operation with several tags under each, and an untagged one under its own area", () => {
      const { grouping, areas } = areasOf(operations);
      expect(grouping).toBe("tag");
      const sizes = Object.fromEntries(
        areas.map((area) => [area.name, area.operations.length])
      );
      expect(sizes).toEqual({ orders: 2, billing: 2, users: 2, "(no tag)": 1 });
    });

    it("counts an operation with several tags once in the totals", () => {
      const { areas } = areasOf(operations);
      expect(touchedFigure(areas)).toEqual({ called: 6, total: 6 });
    });

    it("names the x-tagGroups group a tag sits in", () => {
      const { areas } = areasOf(operations, [
        { name: "Sales", tags: ["orders", "billing"] },
        { name: "People", tags: ["users"] },
      ]);
      const group = (name: string) => areas.find((a) => a.name === name)?.group;
      expect(group("orders")).toBe("Sales");
      expect(group("billing")).toBe("Sales");
      expect(group("users")).toBe("People");
      expect(group("(no tag)")).toBeUndefined();
    });

    it("keeps the groups' tags together when areas tie", () => {
      const { areas } = areasOf(operations, [
        { name: "Sales", tags: ["orders", "billing"] },
        { name: "People", tags: ["users"] },
      ]);
      expect(areas.map((area) => area.group ?? "")).toEqual([
        "Sales",
        "Sales",
        "People",
        "",
      ]);
    });
  });

  it("ignores x-tagGroups when it groups by path", () => {
    const { areas } = areasOf(
      [op("GET", "/books")],
      [{ name: "G", tags: ["books"] }]
    );
    expect(areas[0]?.group).toBeUndefined();
  });
});

describe("figuresOf, one area", () => {
  const operations = [
    op("GET", "/a", { declared: ["200", "404"], seen: ["200", "404"] }),
    op("GET", "/b", { declared: ["200", "404"], seen: ["200"] }),
    op("GET", "/c", { declared: ["200", "401", "403"], called: false }),
  ];

  it("counts what was called, what is complete and the statuses", () => {
    expect(figuresOf(operations)).toEqual({
      total: 3,
      called: 2,
      full: 1,
      statusesDeclared: 7,
      statusesSeen: 3,
      neverCalled: 1,
      statusesNotSeen: 1,
    });
  });

  it("says the gap in words: statuses of a never-called operation are not 'not seen'", () => {
    expect(gapWords(figuresOf(operations))).toBe(
      "1 never called · 1 status not seen"
    );
    expect(gapWords(figuresOf([operations[0] as OperationCoverage]))).toBe(
      "complete"
    );
    expect(
      gapWords(
        figuresOf([
          op("GET", "/x", { called: false }),
          op("GET", "/y", { called: false }),
        ])
      )
    ).toBe("2 never called");
    expect(
      gapWords(
        figuresOf([
          op("GET", "/x", { declared: ["200", "400", "401"], seen: ["200"] }),
        ])
      )
    ).toBe("2 statuses not seen");
  });
});

describe("rankAreas: need first", () => {
  const area = (name: string, operations: OperationCoverage[]) => ({
    name,
    operations,
    figures: figuresOf(operations),
  });
  const full = (path: string) => op("GET", path);
  const never = (path: string) => op("GET", path, { called: false });
  const partial = (path: string) =>
    op("GET", path, { declared: ["200", "404"], seen: ["200"] });

  const ranked = rankAreas([
    area("done", [full("/d1")]),
    area("half", [full("/h1"), never("/h2")]),
    area("big-none", [never("/b1"), never("/b2"), never("/b3")]),
    area("small-none", [never("/s1")]),
    area("worst", [
      full("/w1"),
      never("/w2"),
      never("/w3"),
      never("/w4"),
      never("/w5"),
    ]),
    area("only-statuses", [partial("/p1"), full("/p2")]),
    area("done-big", [full("/e1"), full("/e2")]),
    area("tie-large", [full("/t1"), full("/t2"), never("/t3"), never("/t4")]),
  ]);

  it("lists touched areas with gaps, least covered first and larger first on a tie", () => {
    expect(ranked.gaps.map((a) => a.name)).toEqual([
      "worst", // 1 of 5 called
      "tie-large", // 2 of 4 called: half, and the larger of the two halves
      "half", // 1 of 2 called
      "only-statuses", // everything called, one status not seen
    ]);
  });

  it("keeps the complete areas apart, larger first", () => {
    expect(ranked.complete.map((a) => a.name)).toEqual(["done-big", "done"]);
  });

  it("folds the untouched, larger first", () => {
    expect(ranked.untouched.map((a) => a.name)).toEqual([
      "big-none",
      "small-none",
    ]);
  });
});

describe("orderOperations", () => {
  it("lists a partly seen operation first, then a never-called one, then a complete one", () => {
    const complete = op("GET", "/a");
    const never = op("GET", "/b", { called: false });
    const partly = op("GET", "/c", { declared: ["200", "404"], seen: ["200"] });
    expect(orderOperations([complete, never, partly])).toEqual([
      partly,
      never,
      complete,
    ]);
  });

  it("breaks ties by path, then method", () => {
    const post = op("POST", "/a", { called: false });
    const get = op("GET", "/a", { called: false });
    const other = op("GET", "/0", { called: false });
    expect(orderOperations([post, get, other])).toEqual([other, get, post]);
  });
});

describe("statusClasses", () => {
  it("sums the declared statuses seen against declared per class, and notes a class that saw none", () => {
    const operations = [
      op("GET", "/a", {
        declared: ["200", "404", "500"],
        seen: ["200", "404"],
      }),
      op("GET", "/b", { declared: ["201", "4XX"], seen: ["201"] }),
      op("GET", "/c", { declared: ["200", "default"], called: false }),
    ];
    expect(statusClasses(operations)).toEqual([
      { class: "2xx", seen: 2, declared: 3 },
      { class: "4xx", seen: 1, declared: 2 },
      { class: "5xx", seen: 0, declared: 1 },
    ]);
  });

  it("leaves out a class nothing declares", () => {
    expect(statusClasses([op("GET", "/a")])).toEqual([
      { class: "2xx", seen: 1, declared: 1 },
    ]);
  });
});

describe("the figures of the touched areas", () => {
  const { areas } = areasOf([
    op("GET", "/a"),
    op("POST", "/a", { called: false }),
    op("DELETE", "/a/{id}"),
    op("GET", "/b", { called: false }),
    op("PUT", "/b/{id}", { called: false }),
  ]);
  const ranked = rankAreas(areas);

  it("is the called operations over every operation of the areas the run touched", () => {
    expect(touchedFigure(areas)).toEqual({ called: 2, total: 5 });
    expect(touchedFigure([...ranked.gaps, ...ranked.complete])).toEqual({
      called: 2,
      total: 3,
    });
  });

  it("is zero over zero when nothing was touched", () => {
    expect(touchedFigure([])).toEqual({ called: 0, total: 0 });
  });

  it("gives a share called per method, in the order GET POST PUT PATCH DELETE, others after", () => {
    const operations = [
      op("DELETE", "/x", { called: false }),
      op("GET", "/x"),
      op("OPTIONS", "/x"),
      op("GET", "/y", { called: false }),
      op("PATCH", "/x"),
      op("POST", "/x"),
    ];
    expect(methodFigures(operations)).toEqual([
      { method: "GET", called: 1, total: 2 },
      { method: "POST", called: 1, total: 1 },
      { method: "PATCH", called: 1, total: 1 },
      { method: "DELETE", called: 0, total: 1 },
      { method: "OPTIONS", called: 1, total: 1 },
    ]);
  });

  it("splits reads from writes: GET, HEAD and OPTIONS read", () => {
    const operations = [
      op("GET", "/x"),
      op("GET", "/y", { called: false }),
      op("HEAD", "/z"),
      op("POST", "/x"),
      op("DELETE", "/x", { called: false }),
    ];
    expect(readsAndWrites(operations)).toEqual({
      reads: { called: 2, total: 3 },
      writes: { called: 1, total: 2 },
    });
  });
});

describe("methodChoices", () => {
  it("offers every method of the spec, with the figures of the touched operations", () => {
    const touched = [
      op("GET", "/books"),
      op("GET", "/books/{id}", { called: false }),
    ];
    const all = [...touched, op("PUT", "/shelves/{id}", { called: false })];
    expect(methodChoices(all, touched)).toEqual([
      { method: "GET", called: 1, total: 2 },
      { method: "PUT", called: 0, total: 0 },
    ]);
  });
});
