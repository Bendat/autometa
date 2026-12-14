// The Coverage tab for a large API of 240 operations, a synthetic library back office
// (see `__tests__/library-spec.ts`): grouped by path when its tags are one catch-all, and by tag, under the
// spec's x-tagGroups, when its tags are good.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { libraryCoverage } from "./__tests__/library-spec.js";
import { openReport, type ReportDocument } from "./__tests__/open.js";
import { chooseGrouping, isLarge } from "./model/coverage-areas.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-library-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const text = (node: Element | null | undefined): string =>
  (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const open = (tags: "coarse" | "good"): Promise<ReportDocument> =>
  openReport(dir, "api-coverage-run", "#/x/coverage", undefined, {
    coverage: [libraryCoverage({ tags, calls: true })],
  });
const names = (document: ReportDocument): string[] =>
  [...document.querySelectorAll(".cv-area .cv-aname")].map((node) =>
    text(node)
  );

describe("the synthetic library spec", () => {
  it("is a large API of 240 operations in 30 path areas", () => {
    const doc = libraryCoverage({ tags: "coarse", calls: true });
    expect(doc.operations).toHaveLength(240);
    expect(doc.measures.operations.total).toBe(240);
    expect(isLarge(doc)).toBe(true);
    const areas = new Set(
      doc.operations.map((op) => op.path.split("/").slice(1, 3).join("/"))
    );
    expect(areas.size).toBe(30);
    expect(new Set(doc.operations.map((op) => op.id)).size).toBe(240);
  });

  it("is repeatable: the same options draw the same document", () => {
    expect(libraryCoverage({ tags: "good", calls: true })).toEqual(
      libraryCoverage({ tags: "good", calls: true })
    );
  });

  it("calls nothing when asked not to", () => {
    const doc = libraryCoverage({ tags: "good", calls: false });
    expect(doc.measures.operations.covered).toBe(0);
    expect(doc.inputs.exchanges).toBe(0);
  });
});

describe("a large API whose tags are one catch-all", () => {
  it("falls back to path areas", () => {
    expect(
      chooseGrouping(libraryCoverage({ tags: "coarse", calls: true }).operations)
    ).toBe("path");
  });

  it("is drawn by path, ranked by need, with the untouched areas folded", async () => {
    const document = await open("coarse");
    expect(text(document.querySelector(".cv-areas-head"))).toContain(
      "Area (by path)"
    );
    const drawn = names(document);
    expect(drawn.length).toBeGreaterThan(1);
    expect(drawn.every((name) => name.startsWith("/"))).toBe(true);
    // Only the areas the run touched are rows; the other twenty-odd are folded into one line.
    expect(drawn).toContain("/lending/loans");
    expect(drawn).not.toContain("/catalogue/publishers");
    expect(drawn.length).toBeLessThan(12);
    expect(text(document.querySelector(".cv-scale"))).toMatch(
      /areas this run touched were called/
    );
  });
});

describe("the same API with good tags and x-tagGroups", () => {
  it("is grouped by tag", () => {
    expect(
      chooseGrouping(libraryCoverage({ tags: "good", calls: true }).operations)
    ).toBe("tag");
  });

  it("is drawn by tag, and says which group of tags each area is in", async () => {
    const document = await open("good");
    expect(text(document.querySelector(".cv-areas-head"))).toContain(
      "Area (by tag)"
    );
    const drawn = names(document);
    expect(drawn).toContain("Loans");
    expect(drawn.some((name) => name.startsWith("/"))).toBe(false);
    const loans = [...document.querySelectorAll(".cv-area")].find(
      (row) => text(row.querySelector(".cv-aname")) === "Loans"
    );
    expect(text(loans?.querySelector(".cv-agroup"))).toBe("Lending");
  });
});
