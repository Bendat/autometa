import { equals } from "../core/expect-utils";
import { inspect } from "node:util";

import { EQUALITY_TESTERS, MATCHER_CALL } from "../core/constants";
import { type MatcherContext, shouldFail } from "../core/context";
import { isMatcherValue, type AsymmetricMatcher } from "./asymmetric";

/**
 * The table matchers: `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows`.
 *
 * The subject is an array of objects. The expected side is either the step's table (a
 * `DataTable`, compared as text) or rows built in code (compared by value, so any cell may be a
 * matcher value from `is.*`).
 *
 * Only the table's columns are compared. A column matches a field when the header is equal to the
 * field name, reads a nested field (`customer.name`), or is equal to the field name once
 * camel-cased (`Reports To` matches `reportsTo`).
 */

export type TableMatcherName = "toMatchTable" | "toMatchTableInAnyOrder" | "toContainTableRows";

type Mode = "ordered" | "any-order" | "contains";

/** A cell nobody asked to compare (a code-built row that leaves a column out). */
const NOT_SPECIFIED = Symbol("not specified");

interface ExpectedTable {
  /** `"text"`: cells are strings from a feature table. `"value"`: rows built in code. */
  readonly kind: "text" | "value";
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

interface Resolved {
  readonly found: boolean;
  readonly value: unknown;
}

interface Difference {
  readonly column: string;
  readonly expected: unknown;
  readonly received: Resolved;
  /** The subject value is not a string, number or boolean, so a text cell cannot match it. */
  readonly needsType: boolean;
}

type Op =
  | { readonly type: "common"; readonly expected: number; readonly subject: number }
  | { readonly type: "removed"; readonly expected: number }
  | { readonly type: "added"; readonly subject: number };

export function assertTableMatches<T>(
  ctx: MatcherContext<T>,
  matcher: TableMatcherName,
  expectedInput: unknown
): void {
  const mode: Mode =
    matcher === "toMatchTable"
      ? "ordered"
      : matcher === "toMatchTableInAnyOrder"
        ? "any-order"
        : "contains";

  if (!Array.isArray(ctx.value)) {
    ctx.fail(matcher, {
      message: usageMessage(matcher, `Expected the value to be an array of rows to compare with a table`),
      actual: ctx.value,
    });
  }
  const subject = ctx.value as readonly unknown[];
  const expected = normalizeExpected(ctx, matcher, expectedInput);
  const readers = expected.columns.map((column) => columnReader(column, subject));
  const unknownColumn = readers.find((reader) => !reader.matched);
  if (unknownColumn && subject.length > 0) {
    ctx.fail(matcher, {
      message: usageMessage(matcher, unknownColumn.describeMissing(subject)),
    });
  }

  const cellMatches = (expectedRow: number, subjectRow: number): boolean =>
    differences(expected, readers, expectedRow, subject[subjectRow]).length === 0;

  const matrix = expected.rows.map((_, e) => subject.map((_s, s) => cellMatches(e, s)));
  const alignment =
    mode === "ordered" ? alignInOrder(matrix, expected.rows.length, subject.length) : alignAnyOrder(matrix, subject.length);

  const hasRemoved = alignment.some((op) => op.type === "removed");
  const hasAdded = alignment.some((op) => op.type === "added");
  const pass = mode === "contains" ? !hasRemoved : !hasRemoved && !hasAdded;

  if (!shouldFail(pass, ctx.negated)) {
    return;
  }

  const name = ctx.label ?? "received";
  if (ctx.negated) {
    ctx.fail(matcher, {
      message: [
        `${MATCHER_CALL}.${matcher}(expected)`,
        mode === "contains"
          ? "Expected the rows not to contain every row of the table, but they do."
          : `Expected the rows not to match the table${mode === "ordered" ? " (in order)" : " (in any order)"}, but they do.`,
        subjectSummary(name, subject, expected, readers),
      ].join("\n\n"),
    });
  }

  ctx.fail(matcher, {
    message: buildMessage({
      matcher,
      mode,
      name,
      subject,
      expected,
      readers,
      alignment,
    }),
  });
}

// ---------------------------------------------------------------------------------------------
// The expected side

function normalizeExpected(
  ctx: MatcherContext<unknown>,
  matcher: TableMatcherName,
  input: unknown
): ExpectedTable {
  if (Array.isArray(input)) {
    return fromRows(ctx, matcher, input as readonly unknown[]);
  }
  if (typeof input === "object" && input !== null) {
    const candidate = input as { raw?: unknown; hashes?: unknown };
    if (typeof candidate.raw === "function") {
      const raw = (candidate.raw as () => readonly (readonly string[])[])();
      const [header = [], ...body] = raw;
      return { kind: "text", columns: header, rows: body };
    }
    if (typeof candidate.hashes === "function") {
      return fromRows(ctx, matcher, (candidate.hashes as () => readonly unknown[])());
    }
  }
  return ctx.fail(matcher, {
    message: usageMessage(
      matcher,
      "Expected the table to be the step's table (a DataTable) or an array of rows built in code"
    ),
    actual: input,
  });
}

function fromRows(
  ctx: MatcherContext<unknown>,
  matcher: TableMatcherName,
  rows: readonly unknown[]
): ExpectedTable {
  const columns: string[] = [];
  rows.forEach((row, index) => {
    if (typeof row !== "object" || row === null) {
      ctx.fail(matcher, {
        message: usageMessage(matcher, `Expected row ${index} of the table to be an object, like { drink: "Latte" }`),
        actual: row,
      });
    }
    for (const key of Object.keys(row as object)) {
      if (!columns.includes(key)) {
        columns.push(key);
      }
    }
  });
  return {
    kind: "value",
    columns,
    rows: rows.map((row) =>
      columns.map((column) =>
        Object.prototype.hasOwnProperty.call(row, column)
          ? (row as Record<string, unknown>)[column]
          : NOT_SPECIFIED
      )
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Reading the subject

/** Mirrors the table-header normaliser in `@autometa/gherkin`: `Reports To` becomes `reportsTo`. */
function camelCase(header: string): string | undefined {
  const words = header
    .replace(/[^0-9A-Za-z]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const [first, ...rest] = words;
  if (first === undefined) {
    return undefined;
  }
  return [
    first.toLowerCase(),
    ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()),
  ].join("");
}

interface ColumnReader {
  readonly column: string;
  readonly matched: boolean;
  /** The subject's own top-level field this column reads, for the "not compared" list. */
  readonly consumed: string | undefined;
  read(row: unknown): Resolved;
  describeMissing(subject: readonly unknown[]): string;
}

const MISSING: Resolved = { found: false, value: undefined };

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function readField(row: unknown, header: string): Resolved {
  if (!isObjectLike(row)) {
    return MISSING;
  }
  if (header in row) {
    return { found: true, value: row[header] };
  }
  if (header.includes(".")) {
    const nested = readPath(row, header.split("."));
    if (nested.found) {
      return nested;
    }
  }
  const camel = camelCase(header);
  if (camel !== undefined && camel in row) {
    return { found: true, value: row[camel] };
  }
  return MISSING;
}

function readPath(row: unknown, path: readonly string[]): Resolved {
  let current: unknown = row;
  for (const segment of path) {
    if (!isObjectLike(current) || !(segment in current)) {
      return MISSING;
    }
    current = current[segment];
  }
  return { found: true, value: current };
}

function columnReader(column: string, subject: readonly unknown[]): ColumnReader {
  const read = (row: unknown): Resolved => readField(row, column);
  const hit = subject.map(read).find((resolved) => resolved.found) !== undefined;
  const firstRow = subject.find((row) => read(row).found);
  const consumed = (() => {
    if (!isObjectLike(firstRow)) {
      return undefined;
    }
    if (column in firstRow) {
      return column;
    }
    if (column.includes(".")) {
      return column.split(".")[0];
    }
    return camelCase(column);
  })();
  return {
    column,
    matched: hit || subject.length === 0,
    consumed,
    read,
    describeMissing(rows) {
      const fields = fieldsOf(rows);
      const suggestion = closest(column, fields);
      return [
        `The column "${column}" matches no field of the subject rows.`,
        suggestion === undefined ? undefined : `Did you mean "${suggestion}"?`,
        `Fields: ${fields.length === 0 ? "(none)" : fields.join(", ")}`,
      ]
        .filter((part) => part !== undefined)
        .join(" ");
    },
  };
}

function fieldsOf(rows: readonly unknown[]): string[] {
  const fields: string[] = [];
  for (const row of rows) {
    if (isObjectLike(row)) {
      for (const key of Object.keys(row)) {
        if (!fields.includes(key)) {
          fields.push(key);
        }
      }
    }
  }
  return fields;
}

function closest(word: string, candidates: readonly string[]): string | undefined {
  const target = (camelCase(word) ?? word).toLowerCase();
  let best: { readonly candidate: string; readonly distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = editDistance(target, candidate.toLowerCase());
    if (best === undefined || distance < best.distance) {
      best = { candidate, distance };
    }
  }
  return best !== undefined && best.distance <= Math.max(2, Math.floor(target.length / 3))
    ? best.candidate
    : undefined;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        (previous[j] as number) + 1,
        (current[j - 1] as number) + 1,
        (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[b.length] as number;
}

// ---------------------------------------------------------------------------------------------
// Comparing a row

function differences(
  expected: ExpectedTable,
  readers: readonly ColumnReader[],
  expectedRow: number,
  subjectRow: unknown
): Difference[] {
  const result: Difference[] = [];
  expected.columns.forEach((column, index) => {
    const cell = (expected.rows[expectedRow] as readonly unknown[])[index];
    if (cell === NOT_SPECIFIED) {
      return;
    }
    const received = (readers[index] as ColumnReader).read(subjectRow);
    if (expected.kind === "text") {
      const value = received.value;
      const comparable =
        received.found &&
        (typeof value === "string" || typeof value === "number" || typeof value === "boolean");
      if (!comparable) {
        result.push({
          column,
          expected: cell,
          received,
          needsType: received.found && value !== undefined && value !== null,
        });
      } else if (String(value) !== cell) {
        result.push({ column, expected: cell, received, needsType: false });
      }
      return;
    }
    if (!equals(received.value, cell, EQUALITY_TESTERS)) {
      result.push({ column, expected: cell, received, needsType: false });
    }
  });
  return result;
}

// ---------------------------------------------------------------------------------------------
// Aligning rows

/** Longest common subsequence of rows that match, as a list of operations in table order. */
function alignInOrder(
  matrix: readonly (readonly boolean[])[],
  expectedCount: number,
  subjectCount: number
): Op[] {
  const lengths: number[][] = Array.from({ length: expectedCount + 1 }, () =>
    new Array<number>(subjectCount + 1).fill(0)
  );
  for (let e = expectedCount - 1; e >= 0; e -= 1) {
    for (let s = subjectCount - 1; s >= 0; s -= 1) {
      (lengths[e] as number[])[s] = (matrix[e] as readonly boolean[])[s]
        ? ((lengths[e + 1] as number[])[s + 1] as number) + 1
        : Math.max(
            (lengths[e + 1] as number[])[s] as number,
            (lengths[e] as number[])[s + 1] as number
          );
    }
  }
  const ops: Op[] = [];
  let e = 0;
  let s = 0;
  while (e < expectedCount && s < subjectCount) {
    if ((matrix[e] as readonly boolean[])[s]) {
      ops.push({ type: "common", expected: e, subject: s });
      e += 1;
      s += 1;
    } else if (
      ((lengths[e + 1] as number[])[s] as number) >= ((lengths[e] as number[])[s + 1] as number)
    ) {
      ops.push({ type: "removed", expected: e });
      e += 1;
    } else {
      ops.push({ type: "added", subject: s });
      s += 1;
    }
  }
  for (; e < expectedCount; e += 1) {
    ops.push({ type: "removed", expected: e });
  }
  for (; s < subjectCount; s += 1) {
    ops.push({ type: "added", subject: s });
  }
  return ops;
}

/**
 * Pairs each table row with a distinct subject row that matches it (maximum bipartite
 * matching, so matcher values that overlap cannot starve a later row). Matched pairs come first,
 * in table order, then unmatched table rows, then unmatched subject rows.
 */
function alignAnyOrder(matrix: readonly (readonly boolean[])[], subjectCount: number): Op[] {
  const owner = new Array<number>(subjectCount).fill(-1);
  const place = (e: number, seen: boolean[]): boolean => {
    for (let s = 0; s < subjectCount; s += 1) {
      if (!(matrix[e] as readonly boolean[])[s] || seen[s]) {
        continue;
      }
      seen[s] = true;
      if (owner[s] === -1 || place(owner[s] as number, seen)) {
        owner[s] = e;
        return true;
      }
    }
    return false;
  };
  matrix.forEach((_, e) => place(e, new Array<boolean>(subjectCount).fill(false)));

  const subjectOf = new Map<number, number>();
  owner.forEach((e, s) => {
    if (e !== -1) {
      subjectOf.set(e, s);
    }
  });
  const ops: Op[] = [];
  matrix.forEach((_, e) => {
    const s = subjectOf.get(e);
    if (s !== undefined) {
      ops.push({ type: "common", expected: e, subject: s });
    }
  });
  matrix.forEach((_, e) => {
    if (!subjectOf.has(e)) {
      ops.push({ type: "removed", expected: e });
    }
  });
  owner.forEach((e, s) => {
    if (e === -1) {
      ops.push({ type: "added", subject: s });
    }
  });
  return ops;
}

// ---------------------------------------------------------------------------------------------
// The failure message

interface MessageInput {
  readonly matcher: TableMatcherName;
  readonly mode: Mode;
  readonly name: string;
  readonly subject: readonly unknown[];
  readonly expected: ExpectedTable;
  readonly readers: readonly ColumnReader[];
  readonly alignment: readonly Op[];
}

interface Line {
  readonly marker: " " | "-" | "+";
  readonly cells: readonly string[];
  readonly note?: string;
}

function buildMessage(input: MessageInput): string {
  const { matcher, mode, name, subject, expected, readers, alignment } = input;
  const expectedLabel = (index: number): string =>
    expected.kind === "text" ? `table row ${index + 1}` : `expected[${index}]`;
  const subjectLabel = (index: number): string => `${name}[${index}]`;
  const expectedCells = (index: number): string[] =>
    (expected.rows[index] as readonly unknown[]).map((cell) =>
      cell === NOT_SPECIFIED ? "(any)" : gridText(cell)
    );
  const subjectCells = (index: number): string[] =>
    readers.map((reader) => {
      const resolved = reader.read(subject[index]);
      return resolved.found ? gridText(resolved.value) : "(missing)";
    });

  const lines: Line[] = [];
  const details: string[] = [];

  const hunkOrder: Op[][] = [];
  for (const op of alignment) {
    const last = hunkOrder[hunkOrder.length - 1];
    if (op.type === "common") {
      hunkOrder.push([op]);
    } else if (last !== undefined && last[0]?.type !== "common") {
      last.push(op);
    } else {
      hunkOrder.push([op]);
    }
  }

  for (const hunk of hunkOrder) {
    const first = hunk[0] as Op;
    if (first.type === "common") {
      lines.push({ marker: " ", cells: expectedCells(first.expected) });
      continue;
    }
    const removed = hunk.filter((op): op is Extract<Op, { type: "removed" }> => op.type === "removed");
    const added = hunk.filter((op): op is Extract<Op, { type: "added" }> => op.type === "added");
    for (const op of removed) {
      lines.push({ marker: "-", cells: expectedCells(op.expected), note: expectedLabel(op.expected) });
    }
    if (mode !== "contains") {
      for (const op of added) {
        lines.push({ marker: "+", cells: subjectCells(op.subject), note: subjectLabel(op.subject) });
      }
    }
    if (mode === "ordered") {
      const pairs = Math.min(removed.length, added.length);
      removed.forEach((op, index) => {
        const partner = added[index];
        if (partner === undefined || index >= pairs) {
          details.push(`${expectedLabel(op.expected)}: missing from ${name}`);
          return;
        }
        for (const difference of differences(expected, readers, op.expected, subject[partner.subject])) {
          details.push(describeDifference(subjectLabel(partner.subject), difference));
        }
      });
      added.slice(pairs).forEach((op) => details.push(`${subjectLabel(op.subject)}: not in the table`));
    } else {
      const unmatched = alignment
        .filter((op): op is Extract<Op, { type: "added" }> => op.type === "added")
        .map((op) => op.subject);
      const named = new Set<number>();
      for (const op of removed) {
        const nearest = nearestRow(expected, readers, op.expected, subject, unmatched);
        if (nearest !== undefined) {
          named.add(nearest.subject);
        }
        details.push(
          nearest === undefined
            ? `${expectedLabel(op.expected)}: no ${name} row matches it`
            : `${expectedLabel(op.expected)}: closest is ${subjectLabel(nearest.subject)}, which differs in ${describeDifferences(nearest.differences)}`
        );
      }
      if (mode === "any-order") {
        added
          .filter((op) => !named.has(op.subject))
          .forEach((op) => details.push(`${subjectLabel(op.subject)}: not in the table`));
      }
    }
  }

  const header: Line = { marker: " ", cells: expected.columns.map((column) => column) };
  const widths = expected.columns.map((_, index) =>
    Math.max(
      ...[header, ...lines].map((line) => (line.cells[index] ?? "").length)
    )
  );
  const rendered = [header, ...lines].map((line) => {
    const row = `| ${line.cells.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join(" | ")} |`;
    const text = `    ${line.marker === " " ? " " : line.marker} ${row}`;
    return line.note === undefined ? text : `${text}      ${line.note}`;
  });

  const order =
    mode === "ordered" ? " (in order)" : mode === "any-order" ? " (in any order)" : "";
  const headline =
    mode === "contains"
      ? `The rows do not contain every row of the table.`
      : `The rows do not match the table${order}.`;
  const sections = [
    `${MATCHER_CALL}.${matcher}(expected)`,
    headline,
    subjectSummary(name, subject, expected, readers),
    rendered.join("\n"),
  ];
  if (details.length > 0) {
    sections.push(details.map((detail) => `  ${detail}`).join("\n"));
  }
  return sections.join("\n\n");
}

function subjectSummary(
  name: string,
  subject: readonly unknown[],
  expected: ExpectedTable,
  readers: readonly ColumnReader[]
): string {
  const consumed = new Set(readers.map((reader) => reader.consumed).filter((key) => key !== undefined));
  const notCompared = fieldsOf(subject).filter((field) => !consumed.has(field));
  return [
    `Subject: ${name} (${subject.length} ${subject.length === 1 ? "row" : "rows"}).`,
    `Compared: ${expected.columns.length === 0 ? "(no columns)" : expected.columns.join(", ")}.`,
    notCompared.length === 0 ? undefined : `Not compared: ${notCompared.join(", ")}.`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
}

function nearestRow(
  expected: ExpectedTable,
  readers: readonly ColumnReader[],
  expectedRow: number,
  subject: readonly unknown[],
  candidates: readonly number[]
): { readonly subject: number; readonly differences: Difference[] } | undefined {
  let best: { readonly subject: number; readonly differences: Difference[] } | undefined;
  for (const candidate of candidates) {
    const found = differences(expected, readers, expectedRow, subject[candidate]);
    if (best === undefined || found.length < best.differences.length) {
      best = { subject: candidate, differences: found };
    }
  }
  // Only worth naming when a single cell of several is wrong; otherwise it is a different row.
  return best !== undefined && best.differences.length === 1 && expected.columns.length > 1
    ? best
    : undefined;
}

function describeDifference(where: string, difference: Difference): string {
  const path = `${where}.${difference.column}`;
  const received = difference.received.found ? detailText(difference.received.value) : "(missing)";
  const hint = difference.needsType
    ? " (a table cell is text and this value is not: compare it by value, or declare the column's type)"
    : "";
  return `${path}: expected ${detailText(difference.expected)}, received ${received}${hint}`;
}

function describeDifferences(found: readonly Difference[]): string {
  return found
    .map((difference) => {
      const received = difference.received.found ? detailText(difference.received.value) : "(missing)";
      return `${difference.column} (expected ${detailText(difference.expected)}, received ${received})`;
    })
    .join(", ");
}

/** `StringMatching /^F/`, `Any<Number>`: what Jest prints for a matcher value. */
function describeMatcher(matcher: AsymmetricMatcher<unknown>): string {
  const text = matcher.toAsymmetricMatcher();
  if (matcher.sample === undefined || text !== matcher.toString()) {
    return text;
  }
  return `${text} ${inspect(matcher.sample, { depth: 2, breakLength: Infinity, compact: true })}`;
}

function usageMessage(matcher: TableMatcherName, reason: string): string {
  return `${MATCHER_CALL}.${matcher}(expected)\n\n${reason}.`;
}

/** What a cell looks like inside the table: text as written, no quotes. */
function gridText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return detailText(value);
}

/** What a value looks like in a "expected X, received Y" line: an empty string is visible. */
function detailText(value: unknown): string {
  if (typeof value === "string") {
    return value === "" ? '""' : value;
  }
  if (isMatcherValue(value)) {
    return describeMatcher(value);
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return String(value);
  }
  return inspect(value, { depth: 2, breakLength: Infinity, compact: true, sorted: true });
}
