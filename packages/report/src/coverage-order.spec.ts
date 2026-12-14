// The Coverage tab with more than one spec: the specs the run exercised first, an index to every spec,
// the quiet line for the ones it did not exercise; and a header that stays one line however many groups ran.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openReport } from "./__tests__/open.js";
import { fixturePath } from "./__tests__/helpers.js";
import type { BuildReportOptions } from "./build.js";

type Doc = Record<string, any>;

let dir: string;
const base: Doc = JSON.parse(
  readFileSync(fixturePath("api-coverage.coverage.json"), "utf8")
);
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-order-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const open = (
  hash: string,
  extra: Partial<BuildReportOptions>
): Promise<Document> => openReport(dir, "api-coverage-run", hash, undefined, extra);
const tick = (): Promise<void> =>
  new Promise((resolveTick) => setTimeout(resolveTick, 80));

/** The fixture's document, renamed, with this many exchanges and operations called. */
function spec(name: string, exchanges: number, called: number): Doc {
  const doc = structuredClone(base);
  doc.spec.name = name;
  doc.spec.title = `${name} API`;
  doc.spec.hash = `sha256:${name.padEnd(64, "0")}`;
  doc.inputs.exchanges = exchanges;
  doc.measures.operations = { covered: called, total: 5, percent: called * 20 };
  doc.findings = [];
  return doc;
}

const ADMIN = spec("admin-api", 0, 0);
const CITIES = spec("cdc-cities", 3, 2);
const API = spec("api", 12, 3);
const COUNTRIES = spec("cdc-countries", 0, 0);

const text = (document: Document): string =>
  document.getElementById("app")?.textContent ?? "";
const cards = (document: Document): string[] =>
  [...document.querySelectorAll(".cv-spec .cv-title")].map(
    (heading) => heading.textContent ?? ""
  );

describe("the Coverage tab of a run with several specs", () => {
  it("draws the specs the run exercised first, most exchanges first, and the others in one quiet line", async () => {
    // Argument order is admin-api, cdc-cities, api, cdc-countries: the run used only the middle two.
    const document = await open("#/x/coverage", {
      coverage: [ADMIN, CITIES, API, COUNTRIES],
    });
    const drawn = cards(document);
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toContain("api API");
    expect(drawn[1]).toContain("cdc-cities API");

    const quiet = document.querySelector(".cv-unused");
    expect(quiet?.textContent).toContain(
      "Not exercised by this run: admin-api, cdc-countries"
    );
    expect(
      [...(quiet?.querySelectorAll("button") ?? [])].map((b) => b.textContent)
    ).toEqual(["admin-api", "cdc-countries"]);
  });

  it("breaks a tie by name", async () => {
    const document = await open("#/x/coverage", {
      coverage: [spec("zeta", 4, 1), spec("alpha", 4, 1)],
    });
    expect(cards(document).map((card) => card.split(" ")[0])).toEqual([
      "alpha",
      "zeta",
    ]);
  });

  it("opens the card of an unexercised spec from the quiet line", async () => {
    const document = await open("#/x/coverage", { coverage: [ADMIN, API] });
    expect(cards(document)).toHaveLength(1);
    document.querySelector<HTMLElement>(".cv-unused button")?.click();
    await tick();
    expect(cards(document)).toHaveLength(2);
    expect(cards(document)[1]).toContain("admin-api API");
  });

  it("draws every card, in the given order, when no spec was exercised (a smoke run)", async () => {
    const document = await open("#/x/coverage", {
      coverage: [spec("b-api", 0, 0), spec("a-api", 0, 0)],
    });
    expect(cards(document).map((card) => card.split(" ")[0])).toEqual([
      "b-api",
      "a-api",
    ]);
    expect(document.querySelector(".cv-unused")).toBeNull();
  });

  it("has an index with a row for every spec: its figure, or that it was not exercised, and a link to its card", async () => {
    const document = await open("#/x/coverage", {
      coverage: [ADMIN, CITIES, API, COUNTRIES],
    });
    const rows = [...document.querySelectorAll(".cv-index li")];
    expect(rows.map((row) => row.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "api 3/5",
      "cdc-cities 2/5",
      "admin-api not exercised",
      "cdc-countries not exercised",
    ]);
    // Each row is a link that goes to the card.
    for (const row of rows.slice(0, 2)) {
      const target = row.querySelector("a")?.getAttribute("data-target") ?? "";
      expect(document.getElementById(target)?.classList.contains("cv-spec")).toBe(true);
    }
    // The link of a spec that was not exercised opens its card.
    rows[2]?.querySelector<HTMLElement>("a, button")?.click();
    await tick();
    expect(cards(document)).toHaveLength(3);
  });

  it("has no index for a single spec", async () => {
    const document = await open("#/x/coverage", { coverage: [API] });
    expect(document.querySelector(".cv-index")).toBeNull();
    expect(document.querySelector(".cv-unused")).toBeNull();
    expect(cards(document)).toHaveLength(1);
  });

  it("lists the uncovered operations once: the ranked list, not an inline one as well", async () => {
    const document = await open("#/x/coverage", { coverage: [API, CITIES] });
    expect(text(document)).not.toContain("Never called:");
    expect(document.querySelectorAll(".cv-next").length).toBe(2);
    expect(text(document)).toContain("Not covered yet");
    // The headline figure stays.
    expect(text(document)).toContain("3 of 5 operations called");
  });
});

describe("the header", () => {
  it("carries the brand mark, inline", async () => {
    const document = await open("", { coverage: [API] });
    const logo = document.querySelector("header.top svg.logo");
    expect(logo?.getAttribute("data-mark")).toBe("autometa");
    // The check-bar A: the crossbar is a tick that runs past the right leg.
    const paths = [...(logo?.querySelectorAll("path") ?? [])].map((path) =>
      path.getAttribute("d")
    );
    expect(paths).toEqual([
      "M36.5 108 L64 23 L91.5 108",
      "M42 80 L56.5 92.5 L95 55",
    ]);
    expect(document.querySelector("rect.logo-tile")).toBeNull();
  });

  it("has the brand mark as its favicon", async () => {
    const document = await open("", {});
    const icon = document.querySelector("link[rel=icon]")?.getAttribute("href") ?? "";
    expect(decodeURIComponent(icon)).toContain("M36.5 108 L64 23 L91.5 108");
  });

  it("stays one short line when the title lists many groups: the scope moves under the headline", async () => {
    const groups = Array.from({ length: 30 }, (_, at) => `group-${at + 1}`);
    const document = await open("", {
      config: { title: `places-service hardening (${groups.join(" + ")})` },
    });
    const header = document.querySelector("header.top h1");
    expect(header?.textContent).toBe("Autometa Reportplaces-service hardening");
    expect(header?.textContent).not.toContain("group-1");

    // Compact: three names and a count, and the whole list one click away.
    const scope = document.querySelector(".run-scope");
    expect(scope?.textContent).toContain("In scope (30)");
    expect(scope?.textContent).toContain("group-1, group-2, group-3");
    expect(scope?.textContent).not.toContain("group-4,");
    scope?.querySelector<HTMLElement>("button")?.click();
    await tick();
    for (const group of groups) {
      expect(document.querySelector(".run-scope")?.textContent).toContain(group);
    }
  });

  it("keeps a title with no scope as it is", async () => {
    const document = await open("", { config: { title: "nightly (smoke)" } });
    expect(document.querySelector("header.top h1")?.textContent).toBe(
      "Autometa Reportnightly (smoke)"
    );
    expect(document.querySelector(".run-scope")).toBeNull();
  });

  it("shows a short scope in full, with no count to open", async () => {
    const document = await open("", {
      config: { title: "places-service hardening (cdc-cities + api)" },
    });
    expect(document.querySelector("header.top h1")?.textContent).toBe(
      "Autometa Reportplaces-service hardening"
    );
    const scope = document.querySelector(".run-scope");
    expect(scope?.textContent).toContain("cdc-cities, api");
    expect(scope?.querySelector("button")).toBeNull();
  });
});

describe("declared statuses of an operation", () => {
  /** The fixture with its getOrder 404 not seen (a partial operation). */
  const partial = (): Doc => {
    const doc = spec("api", 12, 3);
    const op = doc.operations.find((o: Doc) => o.id === "getOrder");
    op.state = "partial";
    op.statuses[1].covered = false;
    op.statuses[1].exchanges = 0;
    op.statuses[1].seen = [];
    return doc;
  };

  it("shows no status chip for an operation that was never called, only that it was never called", async () => {
    const document = await open("#/x/coverage", { coverage: [partial()] });
    const row = document.querySelector(".cv-row.s-not-hit");
    expect(row?.textContent).toContain("never called");
    expect(row?.querySelectorAll(".cv-chip")).toHaveLength(0);
    expect(row?.textContent).not.toMatch(/\b204\b|\b404\b/);
  });

  it("fills a seen status and marks a declared status the run did not see in words, not only in colour", async () => {
    const document = await open("#/x/coverage", { coverage: [partial()] });
    const row = document.querySelector(".cv-row.s-partial");
    const chips = [...(row?.querySelectorAll(".cv-chip") ?? [])];
    const seen = chips.find((chip) => chip.textContent?.includes("200"));
    const unseen = chips.find((chip) => chip.textContent?.includes("404"));
    expect(seen?.classList.contains("seen")).toBe(true);
    expect(seen?.textContent).not.toContain("not seen");
    expect(unseen?.classList.contains("unseen")).toBe(true);
    // The words are visible text, not a screen-reader-only extra.
    const visible = [...(unseen?.querySelectorAll(":scope > *") ?? [])]
      .filter((part) => !part.classList.contains("sr"))
      .map((part) => part.textContent)
      .join(" ");
    expect(visible).toContain("not seen");
  });

  it("still lists the declared statuses of a never-called operation when it is opened", async () => {
    const document = await open("#/x/coverage", { coverage: [partial()] });
    document.querySelector<HTMLElement>(".cv-row.s-not-hit .cv-opbtn")?.click();
    await tick();
    const detail = document.querySelector(".cv-drow")?.textContent ?? "";
    expect(detail).toContain("204");
    expect(detail).toContain("not seen");
  });
});

describe("a large spec followed by another", () => {
  it("keeps each spec in its own card, with the long lists inside their own containers", async () => {
    const big = spec("admin-api", 40, 20);
    big.operations = Array.from({ length: 239 }, (_, at) => ({
      id: `operation${at}`,
      method: "GET",
      path: `/system/with/a/very/long/path/${"segment/".repeat(12)}{id${at}}`,
      tags: [],
      deprecated: false,
      state: at < 20 ? "full" : "not-hit",
      exchanges: at < 20 ? 2 : 0,
      scenarios: at < 20 ? 1 : 0,
      statuses: [{ status: "200", covered: at < 20, exchanges: at < 20 ? 2 : 0, seen: at < 20 ? [200] : [] }],
      undeclaredStatuses: [],
    }));
    big.measures.operations = { covered: 20, total: 239, percent: 8.4 };
    const document = await open("#/x/coverage", {
      coverage: [big, spec("api", 12, 3)],
    });
    const drawn = [...document.querySelectorAll(".cv-spec")];
    expect(drawn).toHaveLength(2);
    // The ranked list shows five, and offers the rest; the rest is not listed inline anywhere.
    const first = drawn[0];
    expect(first?.querySelectorAll(".cv-next .next li")).toHaveLength(5);
    expect(first?.textContent).toContain("Show 214 more");
    expect(first?.textContent).not.toContain("Never called:");
    // Nothing of one card is inside the other, and the second keeps its own rings and list.
    expect(drawn[0]?.contains(drawn[1] ?? null)).toBe(false);
    expect(drawn[1]?.querySelectorAll("svg.cv-ring").length).toBeGreaterThan(0);
    // The table is in a container that scrolls, not one that widens the card.
    expect(first?.querySelector(".cv-tablewrap table.cv-ops")).not.toBeNull();
  });
});
