// A synthetic coverage document for a large API: a fictional library back office of 240 operations in
// 30 path areas. The report's tests and its screenshots are made from it, so nothing in them comes from a
// real service. It is the shape `autometa coverage openapi` writes (version 1), with plain data only.
//
// Two variants of its tags:
//   "coarse": nearly every operation carries one catch-all tag ("library"), so the tags do not group it
//             and the report falls back to path areas;
//   "good":   one tag for each area, none on more than half the operations, and `x-tagGroups` that sort the
//             tags under five headings.
// With `calls`, some areas are exercised, to varying depth, so the tab has something to rank; without,
// nothing was called.
import type {
  CoverageDoc,
  OperationCoverage,
  StatusCoverage,
  TagGroup,
} from "../model/coverage.js";

export interface LibraryOptions {
  tags: "coarse" | "good";
  /** Add illustrative calls (a seeded, repeatable pattern), so some areas are touched and some are not. */
  calls: boolean;
}

interface Area {
  /** The path the area's operations start with. */
  path: string;
  /** Its tag in the "good" variant. */
  tag: string;
  /** Extra POST actions on one item, after the usual create, read, update and delete. */
  actions: string[];
  /** Read-only: a list, and the actions, but no create, update or delete. */
  readOnly?: boolean;
  /** The share of its operations the illustrative run calls; absent: the run does not touch it. */
  touched?: number;
}

const AREAS: Area[] = [
  { path: "/catalogue/books", tag: "Books", actions: ["withdraw", "restore", "merge", "flag", "tag"], touched: 0.7 },
  { path: "/catalogue/authors", tag: "Authors", actions: ["merge", "verify", "split"], touched: 0.5 },
  { path: "/catalogue/publishers", tag: "Publishers", actions: ["verify", "merge", "archive"] },
  { path: "/catalogue/editions", tag: "Editions", actions: ["publish", "retire", "withdraw", "reprint"] },
  { path: "/catalogue/subjects", tag: "Subjects", actions: ["merge", "split"] },
  { path: "/catalogue/series", tag: "Series", actions: ["reorder", "archive"] },
  { path: "/stock/copies", tag: "Copies", actions: ["lose", "repair", "retire", "transfer", "audit", "label"] },
  { path: "/stock/shelves", tag: "Shelves", actions: ["relabel", "clear", "merge"] },
  { path: "/stock/branches", tag: "Branches", actions: ["close", "reopen", "audit"] },
  { path: "/stock/suppliers", tag: "Suppliers", actions: ["suspend", "reinstate", "blacklist"] },
  { path: "/stock/orders", tag: "Orders", actions: ["submit", "receive", "cancel", "amend", "close"] },
  { path: "/readers/members", tag: "Members", actions: ["suspend", "reinstate", "merge", "anonymise", "verify", "export"], touched: 0.55 },
  { path: "/readers/memberships", tag: "Memberships", actions: ["renew", "upgrade", "cancel", "pause", "resume"] },
  { path: "/readers/cards", tag: "Cards", actions: ["issue", "block", "replace", "expire", "unblock"] },
  { path: "/readers/groups", tag: "Groups", actions: ["enrol", "remove", "archive"] },
  { path: "/lending/loans", tag: "Loans", actions: ["renew", "return", "recall", "extend"], touched: 0.45 },
  { path: "/lending/reservations", tag: "Reservations", actions: ["fulfil", "cancel", "expire", "reassign"], touched: 0.3 },
  { path: "/lending/holds", tag: "Holds", actions: ["place", "release", "expire", "reassign"] },
  { path: "/lending/interloans", tag: "Interloans", actions: ["request", "receive", "return", "approve"] },
  { path: "/finance/fines", tag: "Fines", actions: ["waive", "reinstate", "dispute", "adjust"], touched: 0.6 },
  { path: "/finance/payments", tag: "Payments", actions: ["refund", "reconcile", "void"] },
  { path: "/finance/donations", tag: "Donations", actions: ["acknowledge", "refund"] },
  { path: "/events/sessions", tag: "Sessions", actions: ["publish", "cancel", "duplicate", "postpone"] },
  { path: "/events/rooms", tag: "Rooms", actions: ["block", "unblock", "merge"] },
  { path: "/events/bookings", tag: "Bookings", actions: ["confirm", "cancel", "move"] },
  { path: "/staff/accounts", tag: "Accounts", actions: ["invite", "disable", "enable", "reset", "verify"], touched: 0.35 },
  { path: "/staff/roles", tag: "Roles", actions: ["grant", "revoke", "clone"] },
  { path: "/audit/entries", tag: "Audit", actions: ["export"], readOnly: true },
  { path: "/health", tag: "Health", actions: [], readOnly: true, touched: 1 },
  { path: "/me", tag: "Session", actions: [], readOnly: true, touched: 1 },
];

/** The five headings the "good" variant sorts its tags under. */
export const LIBRARY_TAG_GROUPS: TagGroup[] = [
  { name: "Collection", tags: ["Books", "Authors", "Publishers", "Editions", "Subjects", "Series"] },
  { name: "Stock", tags: ["Copies", "Shelves", "Branches", "Suppliers", "Orders"] },
  { name: "Readers", tags: ["Members", "Memberships", "Cards", "Groups"] },
  { name: "Lending", tags: ["Loans", "Reservations", "Holds", "Interloans", "Fines", "Payments", "Donations"] },
  { name: "Platform", tags: ["Sessions", "Rooms", "Bookings", "Accounts", "Roles", "Audit", "Health", "Session"] },
];

const STATUSES: Record<string, string[]> = {
  list: ["200", "401", "403"],
  read: ["200", "401", "403", "404"],
  create: ["201", "400", "401", "403", "409", "422"],
  update: ["200", "400", "401", "403", "404", "409"],
  remove: ["204", "401", "403", "404", "409"],
  action: ["200", "400", "401", "403", "404", "409"],
};

interface Template {
  kind: keyof typeof STATUSES;
  method: string;
  path: string;
  id: string;
}

const pascal = (text: string): string =>
  text
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");

function templatesOf(area: Area): Template[] {
  const resource = pascal(area.path);
  const item = `${area.path}/{id}`;
  const made: Template[] = [
    { kind: "list", method: "GET", path: area.path, id: `list${resource}` },
  ];
  if (!area.readOnly) {
    made.push(
      { kind: "create", method: "POST", path: area.path, id: `create${resource}` },
      { kind: "read", method: "GET", path: item, id: `get${resource}` },
      { kind: "update", method: "PATCH", path: item, id: `update${resource}` },
      { kind: "remove", method: "DELETE", path: item, id: `delete${resource}` }
    );
  }
  for (const action of area.actions) {
    made.push({
      kind: area.readOnly ? "list" : "action",
      method: area.readOnly ? "GET" : "POST",
      path: `${area.readOnly ? area.path : item}/${action}`,
      id: `${action}${resource}`,
    });
  }
  return made;
}

/** A repeatable stream of numbers in [0, 1), so a run of the generator always draws the same document. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const status = (code: string, seen: boolean): StatusCoverage => ({
  status: code,
  covered: seen,
  exchanges: seen ? 1 : 0,
  seen: seen ? [Number(code)] : [],
});

/** The synthetic library back office, as the coverage document of its spec. */
export function libraryCoverage(options: LibraryOptions): CoverageDoc & {
  version: 1;
} {
  const next = seeded(11);
  const operations: OperationCoverage[] = AREAS.flatMap((area) =>
    templatesOf(area).map((template): OperationCoverage => {
      const hit = options.calls && area.touched !== undefined && next() < area.touched;
      const full = hit && (area.touched === 1 || next() < 0.55);
      const codes = STATUSES[template.kind] ?? [];
      const statuses = codes.map((code, at) => status(code, hit && (full || at === 0)));
      const tags =
        options.tags === "good"
          ? [area.tag]
          : area.path === "/health" || area.path === "/me"
          ? [area.tag]
          : ["library"];
      return {
        id: template.id,
        method: template.method,
        path: template.path,
        tags,
        deprecated: false,
        state: !hit ? "not-hit" : full ? "full" : "partial",
        // A few calls on most operations, now and then a busy one.
        exchanges: hit ? 1 + Math.floor(-Math.log(1 - next()) * 2) : 0,
        scenarios: hit ? 1 + Math.floor(next() * 3) : 0,
        statuses,
        undeclaredStatuses: [],
      };
    })
  );
  const called = operations.filter((op) => op.state !== "not-hit").length;
  const declared = operations.reduce((sum, op) => sum + op.statuses.length, 0);
  const seen = operations.reduce(
    (sum, op) => sum + op.statuses.filter((entry) => entry.covered).length,
    0
  );
  const percent = (part: number, whole: number): number =>
    Math.round((1000 * part) / whole) / 10;
  return {
    version: 1,
    file: "library.coverage.json",
    spec: {
      name: "library",
      source: "specs/library.yaml",
      hash: `sha256:${"3f9a1c07d2b84e65".repeat(4)}`,
      declaredVersion: "3.0.3",
      title: "Library back office",
      version: "1.0",
    },
    inputs: {
      sources: 1,
      exchanges: operations.reduce((sum, op) => sum + op.exchanges, 0),
      scenarios: options.calls ? 14 : 0,
    },
    measures: {
      operations: { covered: called, total: operations.length, percent: percent(called, operations.length) },
      statuses: { covered: seen, total: declared, percent: percent(seen, declared) },
    },
    operations,
    findings: [],
    skipped: { otherSpecs: [], withoutSpec: 0 },
    ...(options.tags === "good" ? { tagGroups: LIBRARY_TAG_GROUPS } : {}),
  };
}
