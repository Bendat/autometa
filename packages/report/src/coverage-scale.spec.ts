// The Coverage tab for a large spec (D-176): areas ranked by need, a headline for the areas the run
// touched, method buttons, search, status classes, calls per operation and a trend from the history.
// A small spec keeps today's flat list.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { openReport, type ReportDocument } from "./__tests__/open.js";
import type { BuildReportOptions } from "./build.js";
import type { CoverageDoc, OperationCoverage } from "./model/coverage.js";
import type { HistoryPoint } from "./model/history.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-scale-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const tick = (): Promise<void> =>
  new Promise((resolveTick) => setTimeout(resolveTick, 80));
const open = (
  extra: Partial<BuildReportOptions>,
  hash = "#/x/coverage"
): Promise<ReportDocument> =>
  openReport(dir, "api-coverage-run", hash, undefined, extra);

type Kind = "full" | "partial" | "never";
interface Plan {
  area: string;
  method?: string;
  kinds: Kind[];
  tag?: string[];
}

let counter = 0;
/** An operation of the area: both its declared statuses seen (full), only 200 (partial), or never called. */
function operation(plan: Plan, kind: Kind, at: number): OperationCoverage {
  counter += 1;
  const called = kind !== "never";
  const seen =
    kind === "full" ? ["200", "404"] : kind === "partial" ? ["200"] : [];
  return {
    id: `op${counter}`,
    method:
      plan.method ?? (at % 3 === 0 ? "GET" : at % 3 === 1 ? "POST" : "DELETE"),
    path: `/${plan.area}/{id}/x${at}`,
    tags: plan.tag ?? [],
    deprecated: false,
    state: kind === "never" ? "not-hit" : kind === "full" ? "full" : "partial",
    exchanges: called ? 1 + (at % 3) : 0,
    scenarios: called ? 1 : 0,
    statuses: ["200", "404"].map((status) => ({
      status,
      covered: seen.includes(status),
      exchanges: seen.includes(status) ? 1 : 0,
      seen: seen.includes(status) ? [Number(status)] : [],
    })),
    undeclaredStatuses: [],
  };
}

const repeat = (kind: Kind, times: number): Kind[] =>
  Array.from({ length: times }, () => kind);

/**
 * An API of 31 operations in five path areas: books 7 of 10 called (4 complete), authors 6 of 6, loans
 * 1 of 6, fines and staff untouched. The areas the run touched hold 22 operations, 14 of them called.
 */
const PLANS: Plan[] = [
  {
    area: "books",
    kinds: [
      ...repeat("full", 4),
      ...repeat("partial", 3),
      ...repeat("never", 3),
    ],
  },
  { area: "authors", kinds: repeat("full", 6) },
  { area: "loans", kinds: ["partial", ...repeat("never", 5)] },
  { area: "fines", kinds: repeat("never", 5) },
  { area: "staff", kinds: repeat("never", 4) },
];

function api(
  plans: readonly Plan[] = PLANS,
  extra: Partial<CoverageDoc> = {}
): CoverageDoc {
  // The file a run wrote has a version; the report reads it back as a CoverageDoc.
  counter = 0;
  const operations = plans.flatMap((plan) =>
    plan.kinds.map((kind, at) => operation(plan, kind, at))
  );
  const called = operations.filter((op) => op.state !== "not-hit").length;
  const declared = operations.reduce((sum, op) => sum + op.statuses.length, 0);
  const seen = operations.reduce(
    (sum, op) => sum + op.statuses.filter((status) => status.covered).length,
    0
  );
  return {
    version: 1,
    file: "library.coverage.json",
    spec: {
      name: "library",
      source: "openapi.yaml",
      hash: `sha256:${"a".repeat(64)}`,
      declaredVersion: "3.0.3",
      title: "Library API",
      version: "1.0",
    },
    inputs: { sources: 1, exchanges: 40, scenarios: 9 },
    measures: {
      operations: {
        covered: called,
        total: operations.length,
        percent: Math.round((1000 * called) / operations.length) / 10,
      },
      statuses: {
        covered: seen,
        total: declared,
        percent: Math.round((1000 * seen) / declared) / 10,
      },
    },
    operations,
    findings: [],
    skipped: { otherSpecs: [], withoutSpec: 0 },
    ...extra,
  } as CoverageDoc;
}

const text = (node: Element | ReportDocument | null | undefined): string => {
  const element =
    node && "getElementById" in node ? node.getElementById("app") : node;
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
};
const rows = (document: ReportDocument): Element[] => [
  ...document.querySelectorAll(".cv-area"),
];
const rowNamed = (
  document: ReportDocument,
  name: string
): Element | undefined =>
  rows(document).find(
    (row) => row.querySelector(".cv-aname")?.textContent === name
  );
/** Types into a search box the way a person does: the value, then an input event the page listens to. */
function typeInto(input: HTMLInputElement | null, value: string): void {
  if (!input) {
    throw new Error("there is no search box");
  }
  input.value = value;
  const window = input.ownerDocument.defaultView as unknown as {
    Event: new (type: string, init?: EventInit) => Event;
  };
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}
const headOf = (row: Element | undefined): HTMLButtonElement =>
  row?.querySelector(".cv-ahead") as HTMLButtonElement;

describe("a spec below the threshold", () => {
  it("keeps today's flat list, with its ranked list of what is not covered", async () => {
    const small = api(
      PLANS.slice(0, 1).map((plan) => ({
        ...plan,
        kinds: plan.kinds.slice(0, 5),
      }))
    );
    const document = await open({ coverage: [small] });
    expect(document.querySelector(".cv-scale")).toBeNull();
    expect(document.querySelector("table.cv-ops")).not.toBeNull();
    expect(text(document)).toContain("Not covered yet");
  });
});

describe("a spec of 20 operations or more", () => {
  it("states the figure of the areas the run touched, with the whole API on a quieter line", async () => {
    const document = await open({ coverage: [api()] });
    const card = document.querySelector(".cv-scale");
    expect(card).not.toBeNull();
    expect(text(card?.querySelector(".cv-sentence"))).toBe(
      "14 of the 22 operations in the areas this run touched were called"
    );
    expect(text(card?.querySelector(".cv-counts"))).toBe(
      "2 areas have gaps · 1 complete · 2 not touched"
    );
    expect(text(card?.querySelector(".cv-whole"))).toBe(
      "Whole API: 14 of 31 operations (45%) · statuses 24 of 62"
    );
    // The ring says the same figure, in words a screen reader gets.
    expect(card?.querySelector("svg.cv-ring")?.getAttribute("aria-label")).toBe(
      "14 of 22 operations called in the areas this run touched"
    );
    expect(text(card?.querySelector("svg.cv-ring text"))).toBe("64%");
  });

  it("drops the whole-API operations figure when the run touched every area, and keeps the statuses", async () => {
    const all = api(PLANS.slice(0, 3));
    const document = await open({ coverage: [all] });
    expect(text(document.querySelector(".cv-whole"))).toBe(
      "Statuses 24 of 44 seen"
    );
    expect(text(document.querySelector(".cv-counts"))).toBe(
      "2 areas have gaps · 1 complete"
    );
  });

  it("ranks the touched areas with gaps by need, opens the first, and folds the rest", async () => {
    const document = await open({ coverage: [api()] });
    const names = rows(document).map(
      (row) => row.querySelector(".cv-aname")?.textContent
    );
    // Gaps first, least covered first. The complete and untouched areas are not rows until they are opened.
    expect(names).toEqual(["/loans", "/books"]);
    expect(headOf(rows(document)[0]).getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect(headOf(rows(document)[1]).getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(text(document.querySelector(".cv-complete"))).toBe(
      "Complete: /authors (6)"
    );
    const untouched = document.querySelector(".cv-untouched button");
    expect(text(untouched)).toContain(
      "Not touched by this run: 2 areas, 9 operations"
    );
    expect(untouched?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector(".cv-untouched .cv-area")).toBeNull();
  });

  it("says which grouping it uses", async () => {
    const document = await open({ coverage: [api()] });
    expect(text(document.querySelector(".cv-areas-head"))).toContain(
      "Area (by path)"
    );
  });

  it("groups by tag when the spec's tags are meaningful, and names the x-tagGroups group", async () => {
    const tagged = api(
      ["Books", "Readers", "Loans", "Misc"].map(
        (tag, at): Plan => ({
          area: `a${at}`,
          tag: [tag],
          kinds: [...repeat("partial", 2), ...repeat("never", 4)],
        })
      ),
      {
        tagGroups: [
          { name: "Collection", tags: ["Books", "Readers"] },
          { name: "Lending", tags: ["Loans"] },
        ],
      }
    );
    const document = await open({ coverage: [tagged] });
    expect(text(document.querySelector(".cv-areas-head"))).toContain(
      "Area (by tag)"
    );
    const books = rowNamed(document, "Books");
    expect(books).toBeDefined();
    expect(text(books?.querySelector(".cv-agroup"))).toBe("Collection");
    expect(text(rowNamed(document, "Loans")?.querySelector(".cv-agroup"))).toBe(
      "Lending"
    );
    expect(rowNamed(document, "Misc")?.querySelector(".cv-agroup")).toBeNull();
  });

  describe("a collapsed row", () => {
    it("gives the area, how many were called, a bar and the gap in words, and nothing more", async () => {
      const document = await open({ coverage: [api()] });
      const row = rowNamed(document, "/books");
      expect(text(row?.querySelector(".cv-acount"))).toBe("7 of 10 called");
      expect(text(row?.querySelector(".cv-agap"))).toBe(
        "3 never called · 3 statuses not seen"
      );
      expect(row?.querySelector(".cv-abar")).not.toBeNull();
      // Its operations are not in the page until it is opened.
      expect(row?.querySelector("table")).toBeNull();
    });

    it("has a heat strip with one cell per operation, which is no extra text for a screen reader", async () => {
      const document = await open({ coverage: [api()] });
      const strip = rowNamed(document, "/books")?.querySelector(".cv-strip");
      expect(strip?.getAttribute("aria-hidden")).toBe("true");
      const cells = [...(strip?.querySelectorAll("i") ?? [])];
      expect(cells).toHaveLength(10);
      expect(
        cells.filter((cell) => cell.classList.contains("hf"))
      ).toHaveLength(4);
      expect(
        cells.filter((cell) => cell.classList.contains("hp"))
      ).toHaveLength(3);
      expect(
        cells.filter((cell) => cell.classList.contains("hn"))
      ).toHaveLength(3);
      expect(cells[0]?.getAttribute("title")).toMatch(
        /^(GET|POST|DELETE) \/books\/\{id\}\/x\d · /
      );
    });
  });

  describe("an open row", () => {
    it("opens and closes from its button, which says so", async () => {
      const document = await open({ coverage: [api()] });
      const head = headOf(rowNamed(document, "/books"));
      expect(head.tagName).toBe("BUTTON");
      head.click();
      await tick();
      expect(head.getAttribute("aria-expanded")).toBe("true");
      const controlled = document.getElementById(
        head.getAttribute("aria-controls") ?? ""
      );
      expect(controlled?.querySelector("table.cv-aops")).not.toBeNull();
      head.click();
      await tick();
      expect(head.getAttribute("aria-expanded")).toBe("false");
    });

    it("sums the status classes seen against declared, and says 'none seen' in words", async () => {
      const document = await open({ coverage: [api()] });
      const first = rowNamed(document, "/loans");
      // loans: 6 operations declare 200 and 404; one was called, with only 200 seen.
      expect(text(first?.querySelector(".cv-classes"))).toBe(
        "2xx 1/6 4xx 0/6 · none seen"
      );
    });

    it("lists the operations that need a test first, and explains the chips once, in a legend", async () => {
      const document = await open({ coverage: [api()] });
      const first = rowNamed(document, "/loans");
      const listed = [...(first?.querySelectorAll("tr.cv-aop") ?? [])];
      expect(listed).toHaveLength(6);
      expect(listed[0]?.classList.contains("s-partial")).toBe(true);
      expect(listed[1]?.classList.contains("s-not-hit")).toBe(true);
      const legend = first?.querySelector(".cv-akey");
      expect(text(legend)).toContain("all statuses seen");
      expect(text(legend)).toContain("some seen");
      expect(text(legend)).toContain("never called");
      expect(text(legend)).toContain("200 seen");
      expect(text(legend)).toContain("400 not seen");
    });

    it("draws an unseen status dashed, and names it 'not seen' for a pointer and a screen reader, not on every chip", async () => {
      const document = await open({ coverage: [api()] });
      const listed = [
        ...(rowNamed(document, "/loans")?.querySelectorAll("tr.cv-aop") ??
          []),
      ];
      const chips = [...(listed[0]?.querySelectorAll(".cv-chip") ?? [])];
      expect(chips.map((chip) => chip.getAttribute("aria-label"))).toEqual([
        "200 seen",
        "404 not seen",
      ]);
      const unseen = chips[1];
      expect(unseen?.classList.contains("unseen")).toBe(true);
      expect(unseen?.getAttribute("title")).toBe("404 not seen");
      // The words are not printed on the chip: the legend says it once.
      expect(unseen?.textContent?.trim()).toBe("404");
      // A never-called operation has no chip at all.
      expect(listed[1]?.querySelectorAll(".cv-chip")).toHaveLength(0);
      expect(text(listed[1])).toContain("never called");
    });

    it("gives the calls each operation got", async () => {
      const document = await open({ coverage: [api()] });
      const listed = [
        ...(rowNamed(document, "/loans")?.querySelectorAll("tr.cv-aop") ??
          []),
      ];
      expect(text(listed[0]?.querySelector(".cv-calls"))).toBe("1 call");
      headOf(rowNamed(document, "/books")).click();
      await tick();
      const counts = [
        ...(rowNamed(document, "/books")?.querySelectorAll(".cv-calls") ?? []),
      ].map(text);
      expect(counts).toContain("2 calls");
      expect(counts).toContain("3 calls");
    });

    it("opens an operation to its statuses, as the flat list does", async () => {
      const document = await open({ coverage: [api()] });
      const button = rowNamed(
        document,
        "/loans"
      )?.querySelector<HTMLButtonElement>(".cv-opbtn");
      expect(button?.getAttribute("aria-expanded")).toBe("false");
      button?.click();
      await tick();
      expect(button?.getAttribute("aria-expanded")).toBe("true");
      expect(text(document.querySelector(".cv-detail"))).toContain(
        "Declared status"
      );
    });
  });

  describe("the folds", () => {
    it("names a complete area in the one line, and opens it to its operations on a click", async () => {
      const document = await open({ coverage: [api()] });
      const name = document.querySelector<HTMLButtonElement>(
        ".cv-complete button"
      );
      expect(name?.textContent).toBe("/authors");
      name?.click();
      await tick();
      const opened = rowNamed(document, "/authors");
      expect(headOf(opened).getAttribute("aria-expanded")).toBe("true");
      expect(opened?.querySelectorAll("tr.cv-aop")).toHaveLength(6);
    });

    it("opens the untouched areas on a click, largest first", async () => {
      const document = await open({ coverage: [api()] });
      document
        .querySelector<HTMLButtonElement>(".cv-untouched button")
        ?.click();
      await tick();
      const names = [
        ...document.querySelectorAll(".cv-untouched .cv-aname"),
      ].map((n) => n.textContent);
      expect(names).toEqual(["/fines", "/staff"]);
    });
  });

  describe("search and method buttons", () => {
    it("shows a button per method with its share of the touched operations called, and reads against writes", async () => {
      const document = await open({ coverage: [api()] });
      const buttons = [...document.querySelectorAll(".cv-mth")];
      expect(
        buttons.map((button) => text(button.querySelector(".cv-mname")))
      ).toEqual(["GET", "POST", "DELETE"]);
      for (const button of buttons) {
        expect(button.getAttribute("aria-pressed")).toBe("false");
        expect(button.tagName).toBe("BUTTON");
      }
      const shares = buttons.map((button) =>
        text(button.querySelector(".cv-mshare"))
      );
      // 22 operations in the touched areas, 14 called: split by method.
      expect(shares.every((share) => /^\d+\/\d+$/.test(share))).toBe(true);
      expect(
        shares
          .map((share) => Number(share.split("/")[1]))
          .reduce((a, b) => a + b)
      ).toBe(22);
      expect(text(document.querySelector(".cv-rw"))).toMatch(
        /^reads \d+% · writes \d+% called$/
      );
    });

    it("filters the list to the method, and a second press clears it", async () => {
      const document = await open({ coverage: [api()] });
      const post = [
        ...document.querySelectorAll<HTMLButtonElement>(".cv-mth"),
      ].find((button) => text(button.querySelector(".cv-mname")) === "POST");
      post?.click();
      await tick();
      expect(post?.getAttribute("aria-pressed")).toBe("true");
      const methods = new Set(
        [...document.querySelectorAll("tr.cv-aop .cv-m")].map(
          (cell) => cell.textContent
        )
      );
      expect([...methods]).toEqual(["POST"]);
      post?.click();
      await tick();
      expect(post?.getAttribute("aria-pressed")).toBe("false");
    });

    it("lets the search narrow it too, across every area, complete and untouched ones included", async () => {
      const document = await open({ coverage: [api()] });
      const input =
        document.querySelector<HTMLInputElement>(".cv-search input");
      expect(input?.getAttribute("type")).toBe("search");
      typeInto(input, "fines");
      await tick();
      const names = rows(document).map(
        (row) => row.querySelector(".cv-aname")?.textContent
      );
      expect(names).toEqual(["/fines"]);
      expect(
        rowNamed(document, "/fines")?.querySelectorAll("tr.cv-aop")
      ).toHaveLength(5);
      expect(text(document.querySelector(".cv-found"))).toBe(
        "5 operations match"
      );
    });

    it("combines the search with a method, and says when nothing matches", async () => {
      const document = await open({ coverage: [api()] });
      const delete_ = [
        ...document.querySelectorAll<HTMLButtonElement>(".cv-mth"),
      ].find((button) => text(button.querySelector(".cv-mname")) === "DELETE");
      delete_?.click();
      const input =
        document.querySelector<HTMLInputElement>(".cv-search input");
      typeInto(input, "zzz");
      await tick();
      expect(rows(document)).toHaveLength(0);
      expect(text(document.querySelector(".cv-found"))).toBe(
        "No operation matches"
      );
    });
  });

  describe("the trend", () => {
    const point = (at: number, figure?: [number, number]): HistoryPoint => ({
      version: 1,
      id: `earlier-${at}`,
      at,
      durationMs: 10,
      totals: { passed: 1 },
      scenarios: {},
      ...(figure === undefined ? {} : { coverage: { library: figure } }),
    });
    const history = async (points: HistoryPoint[]): Promise<string> => {
      const file = join(
        dir,
        `history-${Math.random().toString(36).slice(2)}.jsonl`
      );
      await writeFile(
        file,
        points.map((p) => JSON.stringify(p)).join("\n") + "\n"
      );
      return file;
    };

    it("draws a line from the history, with the change since the last run", async () => {
      const file = await history([
        point(1, [8, 22]),
        point(2, [10, 22]),
        point(3, [12, 22]),
      ]);
      const document = await open({ coverage: [api()], history: file });
      const trend = document.querySelector(".cv-trend");
      expect(trend?.querySelector("svg")?.getAttribute("aria-label")).toBe(
        "Coverage of the areas this run touched over the last 4 runs: 36% to 64%"
      );
      // 12 of 22 is 55%, this run 14 of 22 is 64%.
      expect(text(trend)).toContain("+9 pts since last run");
    });

    it("says a fall as a fall", async () => {
      const file = await history([point(1, [20, 22]), point(2, [20, 22])]);
      const document = await open({ coverage: [api()], history: file });
      expect(text(document.querySelector(".cv-trend"))).toContain(
        "-27 pts since last run"
      );
    });

    it("draws no line when the history has no figure for the spec, or there is no history", async () => {
      const file = await history([point(1), point(2)]);
      expect(
        (await open({ coverage: [api()], history: file })).querySelector(
          ".cv-trend"
        )
      ).toBeNull();
      expect(
        (await open({ coverage: [api()] })).querySelector(".cv-trend")
      ).toBeNull();
    });
  });

  describe("a finding's link to an operation", () => {
    it("opens its area and the operation, even when the area is folded away", async () => {
      const doc = api();
      const target = doc.operations.find((op) => op.path.startsWith("/fines"));
      if (!target) {
        throw new Error("fixture has no fines operation");
      }
      doc.findings = [
        {
          kind: "undeclared-status",
          operationId: target.id,
          status: 503,
          exchanges: 1,
          scenarios: [],
        },
      ];
      const document = await open({ coverage: [doc] });
      const link = [
        ...document.querySelectorAll<HTMLButtonElement>(".fnd .linkish"),
      ].find((button) => text(button).includes("/fines"));
      expect(link).toBeDefined();
      link?.click();
      // The page opens the area, then the operation, then scrolls: wait for the outcome rather than a fixed delay,
      // which is too short under coverage instrumentation.
      await vi.waitFor(
        () => {
          expect(
            headOf(rowNamed(document, "/fines")).getAttribute("aria-expanded")
          ).toBe("true");
        },
        { timeout: 5000, interval: 25 }
      );
      expect(
        rowNamed(document, "/fines")?.querySelector(
          ".cv-opbtn[aria-expanded='true']"
        )
      ).not.toBeNull();
    });
  });
});
