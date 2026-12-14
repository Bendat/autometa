// The Coverage tab for a large API of 240 operations, a synthetic library back office
// (see `__tests__/library-spec.ts`): grouped by path when its tags are one catch-all, and by tag, under the
// spec's x-tagGroups, when its tags are good.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureRun } from "./__tests__/helpers.js";
import { libraryCoverage } from "./__tests__/library-spec.js";
import { openReport, type ReportDocument } from "./__tests__/open.js";
import { readCoverageDocs } from "./build.js";
import {
  chooseGrouping,
  coverageLabels,
  isLarge,
} from "./model/coverage-areas.js";
import type { CoverageDoc } from "./model/coverage.js";
import { toHistoryPoint } from "./model/history.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-library-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const text = (node: Element | null | undefined): string =>
  (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const openDoc = (doc: CoverageDoc): Promise<ReportDocument> =>
  openReport(dir, "api-coverage-run", "#/x/coverage", undefined, {
    coverage: [doc],
  });
const open = (tags: "coarse" | "good"): Promise<ReportDocument> =>
  openDoc(libraryCoverage({ tags, calls: true }) as CoverageDoc);
const tick = (): Promise<void> =>
  new Promise((resolveTick) => setTimeout(resolveTick, 80));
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
      chooseGrouping(
        libraryCoverage({ tags: "coarse", calls: true }).operations
      )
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

describe("two coverage files with one name", () => {
  /** The library document, written as `<folder>/library.coverage.json` with `called` operations marked. */
  async function write(folder: string, called: number): Promise<string> {
    const doc = libraryCoverage({ tags: "coarse", calls: false });
    doc.operations.slice(0, called).forEach((op) => {
      op.state = "full";
    });
    const path = join(dir, folder, "library.coverage.json");
    await mkdir(join(dir, folder), { recursive: true });
    await writeFile(path, JSON.stringify(doc));
    return path;
  }

  it("keeps each document's own figure in the history, though both files have one basename", async () => {
    const docs = await readCoverageDocs([
      await write("run-a", 3),
      await write("run-b", 9),
    ]);
    const labels = coverageLabels(docs);
    expect(new Set(labels).size).toBe(2);
    expect(labels[0]).toContain("run-a");
    expect(labels[1]).toContain("run-b");
    const point = toHistoryPoint(fixtureRun("all-features.ndjson"), docs);
    expect(Object.keys(point.coverage ?? {})).toHaveLength(2);
    expect(
      Object.values(point.coverage ?? {}).map((entry) => entry[0])
    ).toEqual([3, 9]);
  });

  it("names only the file when the names differ, and leaves a single file's key as it was", async () => {
    const [only] = await readCoverageDocs([await write("solo", 2)]);
    expect(coverageLabels(only ? [only] : [])).toEqual(["library"]);
  });
});

describe("the untouched areas and the method buttons of a large API", () => {
  it("counts an operation once in the untouched summary, though it is under two tags", async () => {
    const doc = libraryCoverage({ tags: "good", calls: true }) as CoverageDoc;
    const op = doc.operations.find((entry) =>
      entry.path.startsWith("/catalogue/publishers")
    );
    expect(op?.state).toBe("not-hit");
    op?.tags.push("Editions");
    const document = await openDoc(doc);
    expect(text(document.querySelector(".cv-ufold"))).toContain(
      "21 areas, 172 operations"
    );
  });

  it("offers a button for a method found only in the areas the run did not touch", async () => {
    const doc = libraryCoverage({ tags: "coarse", calls: true }) as CoverageDoc;
    const op = doc.operations.find((entry) =>
      entry.path.startsWith("/catalogue/publishers")
    );
    expect(op?.state).toBe("not-hit");
    if (op) {
      op.method = "PUT";
    }
    const document = await openDoc(doc);
    const buttons = [...document.querySelectorAll(".cv-mth")];
    const put = buttons.find((button) => text(button).startsWith("PUT"));
    expect(put).toBeDefined();
    // Its figure stays scoped to the touched areas: none of its operations is among them.
    expect(text(put)).toContain("0/0");
    (put as HTMLElement).click();
    await tick();
    expect(text(document.querySelector(".cv-found"))).toBe(
      "1 operation matches"
    );
  });
});
