import { isAbsent, isNullMarker, parseJsonCell, plainValue, readMarker } from "@autometa/gherkin";
import { bytesOf, describeNonJsonBody, parseContentType } from "../content-type";
import type { HTTPResponse } from "../http-response";
import { didYouMean, httpStepsError } from "./errors";
import { getPathValue, resolveFieldPath, setPathValue } from "./fields";
import { isWholePlaceholder, resolveTemplateString, resolveTemplateValues, type TemplateRuntimeContext } from "./templates";

/** How a mapped step reads its table. */
export interface TableConfig {
  /**
   * The body path the table is written to.
   *
   * Default: the whole body.
   */
  readonly fills?: string;
  /**
   * `keyValue` for two-column name and value rows, `rows` for a header row and one item per row.
   *
   * Default: `keyValue` for two columns, else `rows`.
   */
  readonly shape?: "keyValue" | "rows";
  /**
   * Cell types by column name or path: `string`, `int`, `float`, `number`, `boolean`, `json` or a parameter type.
   *
   * Default: text.
   */
  readonly types?: Readonly<Record<string, string>>;
}

export interface NodeParameterTypeLike {
  readonly name: string;
  readonly regexp: readonly RegExp[];
  readonly transformer: (...groups: string[]) => unknown;
  readonly resolve?: (value: unknown, world: unknown) => unknown;
}

export interface ParseTableContext {
  readonly stepLabel: string;
  readonly location?: string;
  readonly fields?: Readonly<Record<string, string>>;
  readonly config?: TableConfig;
  readonly parameterTypes?: readonly NodeParameterTypeLike[];
  /** The step's world, for a parameter type's `resolve`. Its `signal` says whether the step ended. */
  readonly world?: unknown;
  /** Waits for the asynchronous fixtures a `resolve` names; `undefined` when there are none to wait for. */
  readonly prepare?: (source: (...args: never[]) => unknown) => Promise<void> | undefined;
}

/** The doc string a step declared, as the world has it: its content, and the content type written after the opening quotes. */
export function docStringOnWorld(world: Record<string, unknown>): { readonly content: string; readonly mediaType?: string } | undefined {
  const declared = world["docString"] as { readonly content?: unknown; readonly contentType?: unknown } | undefined;
  if (declared === undefined || typeof declared.content !== "string") {
    return undefined;
  }
  return typeof declared.contentType === "string" ? { content: declared.content, mediaType: declared.contentType } : { content: declared.content };
}

/** What a doc string was read as, and why: a check says it in a failure, so a doc string read the wrong way can be found. */
export interface DocStringPayload {
  readonly value: unknown;
  readonly readAs: "json" | "text";
  /** The media type written after the opening quotes, lowercased; `undefined` when there is none. */
  readonly mediaType: string | undefined;
}

/**
 * How much of an untagged doc string is read as JSON. A doc string tagged `json`, `application/json` or `+json` is
 * always JSON, and one tagged with any other media type is always text.
 *
 * - `tagged`: nothing else is (a mapped step's request).
 * - `brackets`: one that opens with `{` or `[` is too (a technical step's request body).
 * - `any`: any that is valid JSON is, `true`, `null`, `42` and `"text"` included, and one that opens with `{` or `[`
 *   must be (a check, so that `true` means the boolean).
 */
export type DocStringJson = "tagged" | "brackets" | "any";

/** Reads a doc string as the value it stands for, as far as `json` says an untagged one is JSON. */
export function readDocStringPayload(
  info: { readonly content: string; readonly mediaType?: string },
  stepLabel: string,
  json: DocStringJson,
  location?: string
): DocStringPayload {
  const trimmedType = info.mediaType?.trim().toLowerCase();
  const mediaType = trimmedType === undefined || trimmedType === "" ? undefined : trimmedType;
  const untagged = mediaType === undefined;
  const trimmed = info.content.trim();
  const taggedJson = mediaType === "json" || mediaType === "application/json" || Boolean(mediaType?.endsWith("+json"));
  const opensLikeJson = untagged && json !== "tagged" && (trimmed.startsWith("{") || trimmed.startsWith("["));
  if (taggedJson || opensLikeJson) {
    try {
      return { value: JSON.parse(info.content), readAs: "json", mediaType };
    } catch (error) {
      throw httpStepsError(
        "AM4505",
        `'${stepLabel}': invalid JSON in docString: ${error instanceof Error ? error.message : String(error)}`,
        location ? { location, cause: error } : { cause: error }
      );
    }
  }
  if (untagged && json === "any") {
    try {
      return { value: JSON.parse(info.content), readAs: "json", mediaType };
    } catch {
      // Not JSON: it is text, as written.
    }
  }
  return { value: info.content, readAs: "text", mediaType };
}

/**
 * Reads a doc string a check compares with a response body. The body decides how far an untagged doc string is JSON
 * (D-163): against a JSON body, any that is valid JSON is (so `true` is the boolean); against a text body (a string the
 * server did not send as JSON) only one that opens with `{` or `[` is, so `true` is the text `true`.
 */
export function readCheckDocString(
  info: { readonly content: string; readonly mediaType?: string },
  stepLabel: string,
  response: HTTPResponse<unknown>,
  location?: string
): DocStringPayload {
  return readDocStringPayload(info, stepLabel, isTextBody(response) ? "brackets" : "any", location);
}

/** Whether the body is text the server did not send as JSON: a string from a `text/*` or XML response, or one with no type. */
export function isTextBody(response: HTTPResponse<unknown>): boolean {
  return typeof response.data === "string" && describeNonJsonBody(response.data, response.headers) !== undefined;
}

/**
 * A line for a check's failure when how a doc string was read may be why it failed: it was read as text and the body is
 * JSON, or it was read as JSON and the body is text. Empty when the reading cannot be the cause.
 */
export function docStringReadingHint(payload: DocStringPayload, response: HTTPResponse<unknown>, noun = "response body"): string {
  const textBody = isTextBody(response);
  if (payload.readAs === "text" && !textBody && response.data !== undefined && bytesOf(response.data) === undefined) {
    const why = payload.mediaType === undefined ? "it is untagged and is not valid JSON" : `it is tagged "${payload.mediaType}"`;
    return `the doc string was read as text (${why}), and the ${noun} is JSON: tag the doc string json ("""json) to compare it as JSON.`;
  }
  if (payload.readAs === "json" && textBody && typeof payload.value !== "string") {
    const type = parseContentType(response.headers)?.mediaType;
    const how = payload.mediaType === undefined ? "it opens with { or [" : `it is tagged "${payload.mediaType}"`;
    return (
      `the doc string was read as JSON (${how}), and the ${noun} is text${type === undefined ? "" : ` (${type})`}: ` +
      'tag the doc string text ("""text) to compare it as text, or, to compare a JSON string, write it in quotes.'
    );
  }
  return "";
}

export function extractRawTable(table: unknown): readonly (readonly string[])[] | undefined {
  if (table === undefined || table === null) {
    return undefined;
  }
  if (Array.isArray(table)) {
    return table as readonly (readonly string[])[];
  }
  if (typeof table === "object" && "raw" in table && typeof (table as { raw?: unknown }).raw === "function") {
    return (table as { raw(): readonly (readonly string[])[] }).raw();
  }
  if (typeof table === "object" && "rows" in table && Array.isArray((table as { rows?: unknown }).rows)) {
    return (table as { rows: readonly (readonly string[])[] }).rows;
  }
  return undefined;
}

const INT_REGEX = /^[+-]?\d+$/;
const FLOAT_REGEX = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function convertCell(
  cell: string,
  typeName: string | undefined,
  columnLabel: string,
  ctx: ParseTableContext
): unknown {
  if (typeName === undefined || typeName === "string") {
    // A cell that is exactly `#null` or `#notpresent` is that marker, read here and nowhere else; `\#null` is the text.
    return readMarker(cell);
  }
  const locOpt = ctx.location ? { location: ctx.location } : undefined;
  const trimmed = cell.trim();

  if (typeName === "int") {
    if (!INT_REGEX.test(trimmed)) {
      throw httpStepsError(
        "AM4505",
        `'${ctx.stepLabel}': column "${columnLabel}" expects int, got ${JSON.stringify(cell)}.`,
        locOpt
      );
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed)) {
      throw httpStepsError(
        "AM4505",
        `'${ctx.stepLabel}': column "${columnLabel}" expects safe int, got ${JSON.stringify(cell)}.`,
        locOpt
      );
    }
    return parsed;
  }

  if (typeName === "float" || typeName === "number") {
    if (!FLOAT_REGEX.test(trimmed)) {
      throw httpStepsError(
        "AM4505",
        `'${ctx.stepLabel}': column "${columnLabel}" expects ${typeName}, got ${JSON.stringify(cell)}.`,
        locOpt
      );
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      throw httpStepsError(
        "AM4505",
        `'${ctx.stepLabel}': column "${columnLabel}" expects finite ${typeName}, got ${JSON.stringify(cell)}.`,
        locOpt
      );
    }
    return parsed;
  }

  if (typeName === "boolean") {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    throw httpStepsError(
      "AM4505",
      `'${ctx.stepLabel}': column "${columnLabel}" expects boolean ("true" or "false"), got ${JSON.stringify(cell)}.`,
      locOpt
    );
  }

  if (typeName === "json") {
    // The cell rule every `json` column has (`parseJsonCell`): `#null`, `#notpresent`, a JSON value, else the text.
    const read = parseJsonCell(cell);
    if (!read.ok) {
      throw httpStepsError("AM4505", `'${ctx.stepLabel}': column "${columnLabel}" has a cell ${JSON.stringify(cell)} that cannot be read: ${read.reason}.`, locOpt);
    }
    return read.value;
  }

  const param = ctx.parameterTypes?.find((entry) => entry.name === typeName);
  if (param) {
    for (const pattern of param.regexp) {
      const anchored = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace(/[gy]/g, ""));
      const match = anchored.exec(cell);
      if (match) {
        const failed = (error: unknown) =>
          httpStepsError(
            "AM4505",
            `'${ctx.stepLabel}': column "${columnLabel}" converter {${typeName}} failed on ${JSON.stringify(cell)}: ${error instanceof Error ? error.message : String(error)}`,
            { ...locOpt, cause: error }
          );
        try {
          const groups = match.slice(1);
          const transformed = param.transformer(...(groups.length > 0 ? groups : [cell]));
          const resolved = resolveCell(param, transformed, ctx);
          if (!isThenable(resolved)) {
            return resolved;
          }
          const settled = Promise.resolve(resolved).catch((error: unknown) => {
            throw failed(error);
          });
          // Marked handled: a later cell may fail the table before this one is awaited.
          settled.catch(() => undefined);
          return settled;
        } catch (error) {
          throw failed(error);
        }
      }
    }
    throw httpStepsError(
      "AM4505",
      `'${ctx.stepLabel}': column "${columnLabel}" expects {${typeName}}, got ${JSON.stringify(cell)}.`,
      locOpt
    );
  }

  const knownTypes = ["string", "int", "float", "number", "boolean", "json", ...(ctx.parameterTypes?.map((p) => p.name) ?? [])];
  throw httpStepsError(
    "AM4505",
    `'${ctx.stepLabel}': unknown table column type "${typeName}" for "${columnLabel}".${didYouMean(typeName, knownTypes)}`,
    locOpt
  );
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function";

/**
 * A column type's `resolve`, given what its transformer returned (once it has) and the step's world, after the fixtures it
 * names are ready. A step that has ended by then calls none.
 */
function resolveCell(param: NodeParameterTypeLike, value: unknown, ctx: ParseTableContext): unknown {
  const { resolve } = param;
  if (resolve === undefined) {
    return value;
  }
  const signal = (ctx.world as { readonly signal?: { readonly aborted?: boolean } } | undefined)?.signal;
  const call = (settled: unknown): unknown => {
    if (signal?.aborted === true) {
      throw new Error("the step ended before this cell was resolved");
    }
    return param.resolve?.(settled, ctx.world);
  };
  const prepared = ctx.prepare?.(resolve as (...args: never[]) => unknown);
  if (prepared !== undefined) {
    return Promise.all([value, prepared]).then(([settled]) => call(settled));
  }
  return isThenable(value) ? Promise.resolve(value).then(call) : call(value);
}

/** Builds a value from its cells at once, or once every asynchronous cell has settled. */
function fromCells(cells: readonly unknown[], build: (values: readonly unknown[]) => unknown): unknown {
  return cells.some(isThenable) ? Promise.all(cells).then(build) : build(cells);
}

function lookupColumnType(
  rawKey: string,
  resolvedPath: string,
  types?: Readonly<Record<string, string>>
): string | undefined {
  if (!types) return undefined;
  if (Object.prototype.hasOwnProperty.call(types, rawKey)) return types[rawKey];
  if (Object.prototype.hasOwnProperty.call(types, resolvedPath)) return types[resolvedPath];
  const lower = rawKey.trim().toLowerCase();
  for (const [k, v] of Object.entries(types)) {
    if (k.trim().toLowerCase() === lower) return v;
  }
  return undefined;
}

/**
 * Reads a step table, once: every cell becomes its value, `#null` and `#notpresent` as the values `nullMarker` and `absent`
 * that a request's final pass (and `plainValue`, for code) reads. A custom column type runs once for each cell.
 */
export function parseStepTable(rawTable: readonly (readonly string[])[], ctx: ParseTableContext): unknown {
  if (rawTable.length === 0) {
    return ctx.config?.shape === "rows" ? [] : {};
  }
  const width = rawTable[0]?.length ?? 0;
  const shape = ctx.config?.shape ?? (width === 2 ? "keyValue" : "rows");

  if (shape === "keyValue") {
    const paths: string[] = [];
    const cells: unknown[] = [];
    for (const row of rawTable) {
      if (row.length < 2) {
        throw httpStepsError(
          "AM4505",
          `'${ctx.stepLabel}': key/value data table rows must have 2 cells (got ${row.length}).`,
          ctx.location ? { location: ctx.location } : undefined
        );
      }
      const rawKey = row[0] ?? "";
      const rawVal = row[1] ?? "";
      const path = resolveFieldPath(rawKey, ctx.fields);
      const typeName = lookupColumnType(rawKey, path, ctx.config?.types);
      paths.push(path);
      cells.push(convertCell(rawVal, typeName, rawKey, ctx));
    }
    return fromCells(cells, (values) => values.reduce<unknown>((acc, value, at) => setPathValue(acc, paths[at] as string, value), {}));
  }

  const headers = rawTable[0] ?? [];
  const columns = headers.map((rawHeader) => {
    const path = resolveFieldPath(rawHeader, ctx.fields);
    return { rawHeader, path, typeName: lookupColumnType(rawHeader, path, ctx.config?.types) };
  });
  const cells = rawTable.slice(1).flatMap((row) => columns.map(({ rawHeader, typeName }, col) => convertCell(row[col] ?? "", typeName, rawHeader, ctx)));
  return fromCells(cells, (values) =>
    rawTable
      .slice(1)
      .map((_row, rowIndex) =>
        columns.reduce<unknown>((item, { path }, col) => setPathValue(item, path, values[rowIndex * columns.length + col]), {})
      )
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function deepMergeObjects(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const existing = out[key];
    if (isPlainRecord(existing) && isPlainRecord(value)) {
      out[key] = deepMergeObjects(existing, value);
    } else if (Array.isArray(existing) && Array.isArray(value)) {
      const merged = [...existing];
      for (let i = 0; i < value.length; i++) {
        const patchEl = value[i];
        const baseEl = merged[i];
        if (isPlainRecord(baseEl) && isPlainRecord(patchEl)) {
          merged[i] = deepMergeObjects(baseEl, patchEl);
        } else if (patchEl !== undefined) {
          merged[i] = patchEl;
        }
      }
      out[key] = merged;
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function applyTableToBody(body: unknown, parsedTable: unknown, fills?: string): unknown {
  if (fills !== undefined && fills.trim() !== "") {
    const current = getPathValue(body, fills).value;
    const mergedTarget =
      isPlainRecord(current) && isPlainRecord(parsedTable)
        ? deepMergeObjects(current, parsedTable)
        : parsedTable;
    return setPathValue(body ?? {}, fills, mergedTarget);
  }
  if (body === undefined) {
    return parsedTable;
  }
  if (isPlainRecord(body) && isPlainRecord(parsedTable)) {
    return deepMergeObjects(body, parsedTable);
  }
  return parsedTable;
}

/**
 * Reads one cell of the overlay table (`the request body is the file {string} with:`). A cell is, in this order: `#null`;
 * `#notpresent` (`absent`); a whole placeholder, which keeps the type of what it resolves to; a JSON number, `true`,
 * `false`, a JSON string in double quotes, an object or an array; otherwise the text as written, with its placeholders
 * resolved. So `200` is a number, `"200"` is the text 200 and `Fake Product New Name` is text. `\#null` is the text
 * `#null`. It is JSON's own reading (`readJsonCell`, which a table column of type `json` uses too), not a guess.
 *
 * What a placeholder produced is a value, not a cell: it is not read again, so an environment value of `#null` is the text.
 */
export function readOverlayCell(cell: string, ctx: TemplateRuntimeContext): unknown {
  const text = cell.trim();
  const locOpt = ctx.location ? { location: ctx.location } : undefined;
  if (isWholePlaceholder(text, ctx.location ? { stepLabel: ctx.stepLabel, location: ctx.location } : { stepLabel: ctx.stepLabel }) !== undefined) {
    return resolveTemplateString(text, ctx);
  }
  const read = parseJsonCell(cell);
  if (!read.ok) {
    throw httpStepsError("AM4505", `'${ctx.stepLabel}': the cell ${JSON.stringify(cell)} cannot be read: ${read.reason}.`, locOpt);
  }
  // The cell is read already: its markers are values, and only its placeholders are left to fill in.
  return resolveTemplateValues(read.value, ctx);
}

/**
 * A step table as a check's matchers read it. A check compares with `#null` and `#notpresent` as matchers, so a cell that
 * was written as one is handed over as the word, and a text that only looks like one (a quoted `"#null"`, or `\#null`
 * written once) gets the backslash the matchers read as "the text", so that it means what the cell said.
 */
export function tableForMatchers(table: unknown): unknown {
  if (isNullMarker(table)) {
    return "#null";
  }
  if (isAbsent(table)) {
    return "#notpresent";
  }
  if (typeof table === "string") {
    return readMarker(table) === table ? table : `\\${table}`;
  }
  if (Array.isArray(table)) {
    return table.map(tableForMatchers);
  }
  if (isPlainRecord(table)) {
    return Object.fromEntries(Object.entries(table).map(([key, entry]) => [key, tableForMatchers(entry)]));
  }
  return table;
}

function isJsonContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return Array.isArray(value) || isPlainRecord(value);
}

/**
 * Applies the rows of an overlay table to a body, in the order written: each row is a path and a cell, set with
 * `setPathValue` (`source.pos`, `lines[1].sku`; a path that is not there is made). A row of `#notpresent` takes the key or
 * the array element out, at once, before the next row is read. The body is not changed; the one it returns has no `absent` left in it.
 */
export function applyOverlayTable(
  body: unknown,
  rawTable: readonly (readonly string[])[],
  ctx: TemplateRuntimeContext
): unknown {
  const locOpt = ctx.location ? { location: ctx.location } : undefined;
  if (!isJsonContainer(body)) {
    throw httpStepsError(
      "AM4505",
      `'${ctx.stepLabel}': the overlay table changes a JSON object or array, and the file is ${typeof body === "string" ? "text" : "not one"}. Use a .json file, or send it as it is with "the request body is the file {string}".`,
      locOpt
    );
  }
  let result: unknown = body;
  for (const row of rawTable) {
    if (row.length !== 2) {
      throw httpStepsError("AM4505", `'${ctx.stepLabel}': overlay table rows must have 2 cells, a path and a value (got ${row.length}).`, locOpt);
    }
    const path = (row[0] ?? "").trim();
    if (path === "") {
      throw httpStepsError("AM4505", `'${ctx.stepLabel}': an overlay table row has no path in its first cell.`, locOpt);
    }
    // A deletion happens before the next row's path is read, so `lines[0]` then `lines[1]` mean what they say in order.
    result = plainValue(setPathValue(result, path, readOverlayCell(row[1] ?? "", ctx)));
  }
  return result;
}
