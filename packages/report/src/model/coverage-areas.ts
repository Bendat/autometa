/**
 * Areas of a large spec, for the Coverage tab. Isomorphic: the report app draws them and the build
 * records their figure in the history, so both read this one file.
 *
 * A spec of {@link AREA_THRESHOLD} operations or more is shown by area. An area is a tag, when the
 * spec's tags are meaningful ({@link chooseGrouping}), else the first two segments of the path. This
 * is only a way of grouping the operations a document already lists: every figure here is a count
 * of a field of the document, and the document's own measures stay the whole-API figures.
 */
import type { CoverageDoc, OperationCoverage, TagGroup } from "./coverage.js";

/** A spec with this many operations or more is shown by area; a smaller one keeps the flat list. */
export const AREA_THRESHOLD = 20;

/** The fewest distinct tags a spec needs for its tags to group it. */
export const MIN_TAGS = 3;

/** No tag may hold more than this share of the operations (a catch-all tag on most of a large API). */
export const MAX_TAG_SHARE = 0.5;

/** More than this share of the operations must carry a tag at all. */
export const MIN_TAGGED_SHARE = 0.5;

/** The name of the area an untagged operation falls in when the spec is grouped by tag. */
export const NO_TAG = "(no tag)";

export type Grouping = "tag" | "path";

/** `covered` of `total` operations. */
export interface Share {
  called: number;
  total: number;
}

/** What one list of operations adds up to. */
export interface Figures {
  total: number;
  /** Operations that were called. */
  called: number;
  /** Operations that were called and had every declared status seen. */
  full: number;
  statusesDeclared: number;
  statusesSeen: number;
  neverCalled: number;
  /** Declared statuses not seen on an operation that was called: a never-called operation says only that. */
  statusesNotSeen: number;
}

export interface Area {
  name: string;
  /** The `x-tagGroups` heading this tag is listed under, when grouped by tag. */
  group?: string | undefined;
  operations: OperationCoverage[];
  figures: Figures;
}

export const isLarge = (doc: CoverageDoc): boolean =>
  doc.operations.length >= AREA_THRESHOLD;

// ---- grouping -----------------------------------------------------------------------------------------

const isParameter = (segment: string): boolean =>
  segment.startsWith("{") && segment.endsWith("}");

/** The first two segments of a path; a trailing `{parameter}` is dropped, so `/a/{id}` is in `/a`. */
export function pathArea(path: string): string {
  const segments = path.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) {
    return "/";
  }
  const area = segments.slice(0, 2);
  if (area.length === 2 && isParameter(area[1] as string)) {
    area.pop();
  }
  return `/${area.join("/")}`;
}

/**
 * Tags when they are meaningful, else paths. They are meaningful when the spec uses at least
 * {@link MIN_TAGS} distinct tags, more than {@link MIN_TAGGED_SHARE} of its operations carry one, and no
 * tag is on more than {@link MAX_TAG_SHARE} of the operations. A spec whose operations all share one
 * catch-all tag groups better by path.
 */
export function chooseGrouping(
  operations: readonly OperationCoverage[]
): Grouping {
  if (operations.length === 0) {
    return "path";
  }
  const perTag = new Map<string, number>();
  let tagged = 0;
  for (const operation of operations) {
    const tags = new Set(operation.tags);
    if (tags.size > 0) {
      tagged += 1;
    }
    for (const tag of tags) {
      perTag.set(tag, (perTag.get(tag) ?? 0) + 1);
    }
  }
  const largest = Math.max(0, ...perTag.values());
  return perTag.size >= MIN_TAGS &&
    tagged / operations.length > MIN_TAGGED_SHARE &&
    largest / operations.length <= MAX_TAG_SHARE
    ? "tag"
    : "path";
}

const count = <T>(items: readonly T[], test: (item: T) => boolean): number =>
  items.reduce((sum, item) => sum + (test(item) ? 1 : 0), 0);

export function figuresOf(operations: readonly OperationCoverage[]): Figures {
  const called = operations.filter(
    (operation) => operation.state !== "not-hit"
  );
  const seenOf = (operation: OperationCoverage): number =>
    count(operation.statuses, (status) => status.covered);
  const declared = (operation: OperationCoverage): number =>
    operation.statuses.length;
  return {
    total: operations.length,
    called: called.length,
    full: count(operations, (operation) => operation.state === "full"),
    statusesDeclared: operations.reduce(
      (sum, operation) => sum + declared(operation),
      0
    ),
    statusesSeen: operations.reduce(
      (sum, operation) => sum + seenOf(operation),
      0
    ),
    neverCalled: operations.length - called.length,
    statusesNotSeen: called.reduce(
      (sum, operation) => sum + declared(operation) - seenOf(operation),
      0
    ),
  };
}

const areaOf = (
  name: string,
  operations: OperationCoverage[],
  group?: string
): Area => ({
  name,
  ...(group === undefined ? {} : { group }),
  operations,
  figures: figuresOf(operations),
});

/**
 * The areas of a spec's operations, and which grouping made them. Grouped by tag, an operation with
 * several tags is in each of its areas (the totals count it once, see {@link touchedFigure}), and an
 * untagged one is in {@link NO_TAG}. With `tagGroups`, the areas of one group stay together and name it.
 */
export function areasOf(
  operations: readonly OperationCoverage[],
  tagGroups: readonly TagGroup[] = []
): { grouping: Grouping; areas: Area[] } {
  const grouping = chooseGrouping(operations);
  const buckets = new Map<string, OperationCoverage[]>();
  const put = (name: string, operation: OperationCoverage): void => {
    const bucket = buckets.get(name);
    if (bucket) {
      bucket.push(operation);
    } else {
      buckets.set(name, [operation]);
    }
  };
  for (const operation of operations) {
    if (grouping === "path") {
      put(pathArea(operation.path), operation);
    } else if (operation.tags.length === 0) {
      put(NO_TAG, operation);
    } else {
      for (const tag of new Set(operation.tags)) {
        put(tag, operation);
      }
    }
  }
  const groupOf = (tag: string): string | undefined =>
    grouping === "tag"
      ? tagGroups.find((group) => group.tags.includes(tag))?.name
      : undefined;
  const areas = [...buckets].map(([name, members]) =>
    areaOf(name, members, groupOf(name))
  );
  if (grouping === "tag" && tagGroups.length > 0) {
    // Groups in the order the spec lists them, a tag no group lists after them; within a group, as found.
    const rank = (area: Area): number => {
      const at = tagGroups.findIndex((group) => group.name === area.group);
      return at < 0 ? tagGroups.length : at;
    };
    areas.sort((a, b) => rank(a) - rank(b));
  }
  return { grouping, areas };
}

// ---- ranking ------------------------------------------------------------------------------------------

/**
 * Areas by need. Touched areas with a gap first, least covered first (the larger one first on a tie),
 * then the complete ones, then the untouched. The order within each is stable, by name.
 */
export function rankAreas(areas: readonly Area[]): {
  gaps: Area[];
  complete: Area[];
  untouched: Area[];
} {
  const share = (area: Area): number =>
    area.figures.total === 0 ? 1 : area.figures.called / area.figures.total;
  const bySize = (a: Area, b: Area): number =>
    b.figures.total - a.figures.total || a.name.localeCompare(b.name);
  const touched = areas.filter((area) => area.figures.called > 0);
  return {
    gaps: touched
      .filter((area) => area.figures.full < area.figures.total)
      .sort((a, b) => share(a) - share(b) || bySize(a, b)),
    complete: touched
      .filter((area) => area.figures.full === area.figures.total)
      .sort(bySize),
    untouched: areas.filter((area) => area.figures.called === 0).sort(bySize),
  };
}

const ORDER_OF_STATE = { partial: 0, "not-hit": 1, full: 2 } as const;

/** The operations of an area as its open row lists them: what needs a test first, a complete one last. */
export const orderOperations = (
  operations: readonly OperationCoverage[]
): OperationCoverage[] =>
  [...operations].sort(
    (a, b) =>
      ORDER_OF_STATE[a.state] - ORDER_OF_STATE[b.state] ||
      a.path.localeCompare(b.path) ||
      a.method.localeCompare(b.method)
  );

// ---- figures ------------------------------------------------------------------------------------------

/** Every operation of the areas, once: with tags, one operation can sit in several areas. */
export function distinctOperations(
  areas: readonly Area[]
): OperationCoverage[] {
  const seen = new Set<OperationCoverage>();
  for (const area of areas) {
    for (const operation of area.operations) {
      seen.add(operation);
    }
  }
  return [...seen];
}

/** Operations called over operations, in these areas, each operation once. */
export function touchedFigure(areas: readonly Area[]): Share {
  const operations = distinctOperations(areas);
  return {
    called: count(operations, (operation) => operation.state !== "not-hit"),
    total: operations.length,
  };
}

/** What is missing, in words: "14 never called · 17 statuses not seen", or "complete". */
export function gapWords(figures: Figures): string {
  const parts: string[] = [];
  if (figures.neverCalled > 0) {
    parts.push(`${figures.neverCalled} never called`);
  }
  if (figures.statusesNotSeen > 0) {
    parts.push(
      `${figures.statusesNotSeen} ${
        figures.statusesNotSeen === 1 ? "status" : "statuses"
      } not seen`
    );
  }
  return parts.join(" · ") || "complete";
}

export interface StatusClass {
  /** `2xx`, `4xx`: the first digit of the declared status. */
  class: string;
  seen: number;
  declared: number;
}

/**
 * Declared statuses seen against declared, per class (`2xx`, `4xx`, `5xx`, and `1xx` or `3xx` where a
 * spec declares them). `default` is not a class. A class nothing declares is left out. A class with
 * `seen: 0` is the one worth a word ("none seen").
 */
export function statusClasses(
  operations: readonly OperationCoverage[]
): StatusClass[] {
  const classes = new Map<string, StatusClass>();
  for (const operation of operations) {
    for (const status of operation.statuses) {
      const digit = /^[1-5]/.exec(status.status)?.[0];
      if (digit === undefined) {
        continue;
      }
      const key = `${digit}xx`;
      const entry = classes.get(key) ?? { class: key, seen: 0, declared: 0 };
      entry.declared += 1;
      if (status.covered) {
        entry.seen += 1;
      }
      classes.set(key, entry);
    }
  }
  return [...classes.values()].sort((a, b) => a.class.localeCompare(b.class));
}

const METHOD_ORDER = ["GET", "POST", "PUT", "PATCH", "DELETE"];

export interface MethodFigure extends Share {
  method: string;
}

/** Share called per HTTP method: the usual five in their usual order, any other method after them. */
export function methodFigures(
  operations: readonly OperationCoverage[]
): MethodFigure[] {
  const methods = new Map<string, Share>();
  for (const operation of operations) {
    const method = operation.method.toUpperCase();
    const share = methods.get(method) ?? { called: 0, total: 0 };
    share.total += 1;
    if (operation.state !== "not-hit") {
      share.called += 1;
    }
    methods.set(method, share);
  }
  const position = (method: string): number => {
    const at = METHOD_ORDER.indexOf(method);
    return at < 0 ? METHOD_ORDER.length : at;
  };
  return [...methods]
    .map(([method, share]) => ({ method, ...share }))
    .sort(
      (a, b) =>
        position(a.method) - position(b.method) ||
        a.method.localeCompare(b.method)
    );
}

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Share called of the operations that only read (GET, HEAD, OPTIONS) and of the ones that write. */
export function readsAndWrites(operations: readonly OperationCoverage[]): {
  reads: Share;
  writes: Share;
} {
  const reads = operations.filter((operation) =>
    READS.has(operation.method.toUpperCase())
  );
  const writes = operations.filter(
    (operation) => !READS.has(operation.method.toUpperCase())
  );
  const share = (list: readonly OperationCoverage[]): Share => ({
    called: count(list, (operation) => operation.state !== "not-hit"),
    total: list.length,
  });
  return { reads: share(reads), writes: share(writes) };
}

/**
 * The methods to offer as buttons: every method of the spec, in the usual order, with its figure over the
 * operations of the touched areas. A method found only in areas the run did not touch has a button (to
 * find those operations) and a figure of 0 of 0.
 */
export function methodChoices(
  all: readonly OperationCoverage[],
  touched: readonly OperationCoverage[]
): MethodFigure[] {
  const figures = new Map(
    methodFigures(touched).map((entry) => [entry.method, entry])
  );
  return methodFigures(all).map(
    (entry) =>
      figures.get(entry.method) ?? { method: entry.method, called: 0, total: 0 }
  );
}

/** The documents' names as the index and the history key them: the name, and the file when two share a name. */
export function coverageLabels(docs: readonly CoverageDoc[]): string[] {
  const tally = new Map<string, number>();
  for (const doc of docs) {
    tally.set(doc.spec.name, (tally.get(doc.spec.name) ?? 0) + 1);
  }
  return docs.map((doc) =>
    (tally.get(doc.spec.name) ?? 0) > 1
      ? `${doc.spec.name} (${doc.file})`
      : doc.spec.name
  );
}

/**
 * The figure of a document the headline gives and the history keeps: operations called in the areas
 * the run touched. A small spec has no areas, and its figure is the whole spec's.
 */
export function headlineFigure(doc: CoverageDoc): Share {
  if (!isLarge(doc)) {
    return {
      called: count(
        doc.operations,
        (operation) => operation.state !== "not-hit"
      ),
      total: doc.operations.length,
    };
  }
  const { areas } = areasOf(doc.operations, doc.tagGroups);
  const { gaps, complete } = rankAreas(areas);
  const touched = touchedFigure([...gaps, ...complete]);
  // A run that touched nothing has no area to speak of: the figure is the whole API's, which is nothing.
  return touched.total === 0 ? touchedFigure(areas) : touched;
}
