import { randomUUID } from "node:crypto";
import { sharedState } from "@autometa/errors";
import { isAbsent, plainValue, readMarker } from "@autometa/gherkin";
import { MIN_SECRET_LENGTH, redact, redactBytes, registerSecrets } from "@autometa/env";
import type { HTTPResponse } from "../http-response";
import { didYouMean, HttpStepsError, httpStepsError } from "./errors";
import { getPathValue } from "./fields";
import {
  BUILT_IN_NAMES,
  customFunction,
  FILE_FUNCTION,
  isBuiltIn,
  isBytes,
  knownFunctionNames,
  runFunction,
  UNIQUE_FUNCTIONS,
  type PlaceholderFunctions,
} from "./functions";

const RESERVED_ROOTS = new Set(["uuid", "now", "table", "docString", "env", ...UNIQUE_FUNCTIONS]);

/**
 * What a placeholder holds (D-164): a path as today (`order.data.ticket`), a literal (`'text'`, `42`) or a call of a named
 * function on expressions (`base64(json(change))`), a call optionally followed by a path (`parseJson(text).after.id`).
 * Operators, conditions and code are not part of it: a reader needs no language to read one.
 */
export type PlaceholderExpr =
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "literal"; readonly value: string | number }
  | {
      readonly kind: "call";
      readonly name: string;
      readonly args: readonly PlaceholderExpr[];
      /** The path that follows the call, without its leading dot: `after.CityNO`, `[1]`. Empty when there is none. */
      readonly rest: string;
      /** The call as written, for messages and for the mask of a secret it makes. */
      readonly source: string;
    };

type TemplateToken =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "placeholder"; readonly expr: string; readonly parsed: PlaceholderExpr };

/** A placeholder that cannot be read. Turned into AM4502 by whoever knows the step it was written in. */
class PlaceholderSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaceholderSyntaxError";
  }
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

interface Cursor {
  readonly text: string;
  readonly start: number;
  pos: number;
}

const WRITE_HINT = `Write a path such as "#(order.data.ticket)" or a call such as "#(base64(json(change)))", or "\\#(" for a literal "#(".`;

function syntaxError(cursor: Cursor, reason: string): PlaceholderSyntaxError {
  const written = cursor.text.slice(cursor.start, cursor.start + 60);
  return new PlaceholderSyntaxError(
    `malformed placeholder "${written}${cursor.text.length > cursor.start + 60 ? "…" : ""}": ${reason}. ${WRITE_HINT}`
  );
}

function skipSpace(cursor: Cursor): void {
  while (cursor.pos < cursor.text.length && /\s/.test(cursor.text[cursor.pos] as string)) {
    cursor.pos += 1;
  }
}

/** The characters of a path: up to a `(`, `)` or `,`, with a `[...]` taken whole (a key in quotes may hold any of them). */
function readPath(cursor: Cursor): string {
  const begin = cursor.pos;
  while (cursor.pos < cursor.text.length) {
    const ch = cursor.text[cursor.pos] as string;
    if (ch === "(" || ch === ")" || ch === ",") {
      break;
    }
    if (ch === "[") {
      const close = cursor.text.indexOf("]", cursor.pos + 1);
      cursor.pos = close === -1 ? cursor.text.length : close + 1;
      continue;
    }
    cursor.pos += 1;
  }
  return cursor.text.slice(begin, cursor.pos);
}

function readQuoted(cursor: Cursor): string {
  let value = "";
  cursor.pos += 1;
  while (cursor.pos < cursor.text.length) {
    const ch = cursor.text[cursor.pos] as string;
    const next = cursor.text[cursor.pos + 1];
    if (ch === "\\" && (next === "'" || next === "\\")) {
      value += next;
      cursor.pos += 2;
      continue;
    }
    if (ch === "'") {
      cursor.pos += 1;
      return value;
    }
    value += ch;
    cursor.pos += 1;
  }
  throw syntaxError(cursor, "a quoted text is never closed");
}

function parseExpr(cursor: Cursor, top: boolean): PlaceholderExpr {
  skipSpace(cursor);
  if (cursor.text[cursor.pos] === "'") {
    return { kind: "literal", value: readQuoted(cursor) };
  }
  const begin = cursor.pos;
  const raw = readPath(cursor);
  if (cursor.text[cursor.pos] !== "(") {
    const path = raw.trim();
    if (path === "") {
      if (top) {
        return { kind: "path", path };
      }
      throw syntaxError(cursor, "an argument is empty");
    }
    return NUMBER.test(path) ? { kind: "literal", value: Number(path) } : { kind: "path", path };
  }

  const name = raw.trim();
  if (!IDENTIFIER.test(name)) {
    throw syntaxError(cursor, name === "" ? "a call has no function name" : `"${name}" is not a function name`);
  }
  cursor.pos += 1;
  const args: PlaceholderExpr[] = [];
  skipSpace(cursor);
  if (cursor.text[cursor.pos] === ")") {
    cursor.pos += 1;
  } else {
    for (;;) {
      args.push(parseExpr(cursor, false));
      skipSpace(cursor);
      const ch = cursor.text[cursor.pos];
      if (ch === undefined) {
        throw syntaxError(cursor, "the call is never closed");
      }
      cursor.pos += 1;
      if (ch === ")") {
        break;
      }
      if (ch !== ",") {
        throw syntaxError(cursor, `expected "," or ")" but found "${ch}"`);
      }
    }
  }
  let rest = "";
  const after = cursor.text[cursor.pos];
  if (after === "." || after === "[") {
    rest = readPath(cursor).trim().replace(/^\./, "");
  }
  return { kind: "call", name, args, rest, source: cursor.text.slice(begin, cursor.pos).trim() };
}

/** Reads the placeholder that starts at `start` (a `#(`): its expression and the index after its closing `)`. */
function parsePlaceholder(text: string, start: number): { readonly expr: string; readonly parsed: PlaceholderExpr; readonly end: number } {
  const cursor: Cursor = { text, start, pos: start + 2 };
  const parsed = parseExpr(cursor, true);
  skipSpace(cursor);
  if (cursor.pos >= text.length) {
    throw syntaxError(cursor, "the placeholder is never closed");
  }
  if (text[cursor.pos] !== ")") {
    throw syntaxError(cursor, `expected ")" but found "${text[cursor.pos]}"`);
  }
  return { expr: text.slice(start + 2, cursor.pos).trim(), parsed, end: cursor.pos + 1 };
}

/** Where a template was written, for the message of a placeholder that cannot be read. */
interface TemplateSite {
  readonly stepLabel?: string;
  readonly location?: string;
}

/**
 * Single-pass scanner for `#(...)` placeholders and `\#(...)` escapes.
 * Scanning character-by-character ensures adjacent placeholders like `#(a)#(b)` never consume
 * each other's delimiter characters. A placeholder that cannot be read is AM4502, never literal text.
 */
function scanTemplate(text: string, site?: TemplateSite): TemplateToken[] {
  const tokens: TemplateToken[] = [];
  let buffer = "";
  let i = 0;

  const flushText = () => {
    if (buffer !== "") {
      tokens.push({ kind: "text", value: buffer });
      buffer = "";
    }
  };

  while (i < text.length) {
    if (text.startsWith("\\#(", i)) {
      buffer += "#(";
      i += 3;
      continue;
    }
    if (text.startsWith("#(", i)) {
      let read: ReturnType<typeof parsePlaceholder>;
      try {
        read = parsePlaceholder(text, i);
      } catch (error) {
        if (error instanceof PlaceholderSyntaxError) {
          const prefix = site?.stepLabel !== undefined ? `'${site.stepLabel}': ` : "";
          throw httpStepsError("AM4502", `${prefix}${error.message}`, site?.location ? { location: site.location } : undefined);
        }
        throw error;
      }
      flushText();
      tokens.push({ kind: "placeholder", expr: read.expr, parsed: read.parsed });
      i = read.end;
      continue;
    }
    buffer += text[i] ?? "";
    i += 1;
  }

  flushText();
  return tokens;
}

export interface TemplateValidationContext {
  readonly stepLabel: string;
  readonly location?: string;
  readonly argNames: ReadonlySet<string>;
  readonly responseKeys: ReadonlySet<string>;
  /** The functions the pack declares, besides the built-ins. */
  readonly functions?: PlaceholderFunctions;
}

export interface StoredResponseRef {
  readonly response: HTTPResponse<unknown>;
  readonly phrase: string;
  readonly stepText?: string;
}

export interface TemplateRuntimeContext {
  readonly args: Readonly<Record<string, unknown>>;
  readonly hasTable: boolean;
  readonly table?: unknown;
  readonly hasDocString: boolean;
  readonly docString?: unknown;
  readonly env: Readonly<Record<string, unknown>>;
  /**
   * The scenario's `unique` (the world's member), which `#(unique)`, `#(uniqueInt)` and their named calls read, so a name in a
   * mapping is the value a step reads with `unique.id(name)`.
   */
  readonly unique?: { id(name?: string): string; int(name?: string): number };
  getResponse(key: string): StoredResponseRef | undefined;
  readonly stepLabel: string;
  readonly location?: string;
  /** The functions the pack declares, besides the built-ins. */
  readonly functions?: PlaceholderFunctions;
  /** Reads a payload file for `file('name')`: the pack's reader, which resolves the file's own placeholders. */
  readonly readFile?: (name: string, ctx: TemplateRuntimeContext) => unknown;
  /** The payload files being read, outermost first: a file that leads back to one of them is AM4510. */
  readonly fileStack?: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** The text of every placeholder in a value, as written. Throws AM4502 for one that cannot be read. */
export function extractPlaceholders(value: unknown, site?: TemplateSite): string[] {
  const found: string[] = [];
  walkStrings(value, (text) => {
    for (const token of scanTemplate(text, site)) {
      if (token.kind === "placeholder") {
        found.push(token.expr);
      }
    }
  });
  return found;
}

function walkPlaceholders(value: unknown, site: TemplateSite | undefined, visit: (parsed: PlaceholderExpr, source: string) => void): void {
  walkStrings(value, (text) => {
    for (const token of scanTemplate(text, site)) {
      if (token.kind === "placeholder") {
        visit(token.parsed, token.expr);
      }
    }
  });
}

function walkStrings(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") {
    visit(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walkStrings(item, visit);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const entry of Object.values(value)) {
      walkStrings(entry, visit);
    }
  }
}

/** A name for `unique`: a text with something in it, written in place. */
function isNameLiteral(expr: PlaceholderExpr): expr is { readonly kind: "literal"; readonly value: string } {
  return expr.kind === "literal" && typeof expr.value === "string" && expr.value.trim() !== "";
}

/** Every path a placeholder reads, however deep in calls: `base64(json(table.x))` reads `table.x`. */
function pathsOf(parsed: PlaceholderExpr): string[] {
  if (parsed.kind === "path") {
    return [parsed.path];
  }
  if (parsed.kind === "call") {
    return parsed.args.flatMap(pathsOf);
  }
  return [];
}

export function referencesTablePlaceholder(value: unknown): boolean {
  let found = false;
  walkPlaceholders(value, undefined, (parsed) => {
    if (pathsOf(parsed).some((path) => splitRoot(path).root === "table")) {
      found = true;
    }
  });
  return found;
}

function splitRoot(expr: string): { readonly root: string; readonly rest: string } {
  const trimmed = expr.trim();
  const dot = trimmed.indexOf(".");
  const bracket = trimmed.indexOf("[");
  let cut = -1;
  if (dot !== -1 && bracket !== -1) {
    cut = Math.min(dot, bracket);
  } else {
    cut = dot !== -1 ? dot : bracket;
  }
  if (cut === -1) {
    return { root: trimmed, rest: "" };
  }
  const root = trimmed.slice(0, cut);
  const rest = trimmed[cut] === "." ? trimmed.slice(cut + 1) : trimmed.slice(cut);
  return { root, rest };
}

export function validateTemplatePlaceholders(
  value: unknown,
  ctx: TemplateValidationContext
): { readonly envKeys: readonly string[] } {
  const envKeys: string[] = [];
  const validRoots = [...RESERVED_ROOTS, ...ctx.argNames, ...ctx.responseKeys];
  const locOpt = ctx.location ? { location: ctx.location } : undefined;

  const validatePath = (expr: string): void => {
    if (expr === "") {
      throw httpStepsError(
        "AM4502",
        `'${ctx.stepLabel}': empty placeholder "#()". Write a variable, response, env, table, docString, or built-in name inside #(...).`,
        locOpt
      );
    }
    const { root, rest } = splitRoot(expr);
    if (root === "env") {
      if (rest === "" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(rest)) {
        throw httpStepsError(
          "AM4502",
          `'${ctx.stepLabel}': placeholder "#(${expr})" must name a single env key, such as "#(env.API_KEY)".`,
          locOpt
        );
      }
      if (!envKeys.includes(rest)) {
        envKeys.push(rest);
      }
      return;
    }
    if ((root === "uuid" || root === "now" || UNIQUE_FUNCTIONS.includes(root)) && rest !== "") {
      throw httpStepsError(
        "AM4502",
        `'${ctx.stepLabel}': built-in "#(${root})" takes no property path (got "#(${expr})").`,
        locOpt
      );
    }
    if (RESERVED_ROOTS.has(root) || ctx.argNames.has(root) || ctx.responseKeys.has(root)) {
      return;
    }

    const argsList = ctx.argNames.size > 0 ? [...ctx.argNames].join(", ") : "none";
    const respList = ctx.responseKeys.size > 0 ? [...ctx.responseKeys].join(", ") : "none";
    throw httpStepsError(
      "AM4502",
      `'${ctx.stepLabel}': template uses "#(${expr})", which is unknown. Available args: ${argsList}; responses: ${respList}.${didYouMean(root, validRoots)}`,
      locOpt
    );
  };

  const validate = (parsed: PlaceholderExpr): void => {
    if (parsed.kind === "path") {
      validatePath(parsed.path);
      return;
    }
    if (parsed.kind === "call") {
      if (!isBuiltIn(parsed.name) && customFunction(ctx.functions, parsed.name) === undefined) {
        throw unknownFunction(parsed, ctx.stepLabel, ctx.functions, ctx.location);
      }
      if (UNIQUE_FUNCTIONS.includes(parsed.name)) {
        refuseBadUniqueCall(parsed, ctx.stepLabel, locOpt);
        return;
      }
      for (const arg of parsed.args) {
        validate(arg);
      }
    }
  };

  walkPlaceholders(value, ctx.location ? { stepLabel: ctx.stepLabel, location: ctx.location } : { stepLabel: ctx.stepLabel }, (parsed) => validate(parsed));

  return { envKeys };
}

function unknownFunction(
  call: Extract<PlaceholderExpr, { kind: "call" }>,
  stepLabel: string,
  functions: PlaceholderFunctions | undefined,
  location: string | undefined
): HttpStepsError {
  const known = knownFunctionNames(functions);
  const own = Object.keys(functions ?? {});
  return httpStepsError(
    "AM4502",
    `'${stepLabel}': unknown function "${call.name}" in "#(${call.source})". Built-in functions: ${BUILT_IN_NAMES.join(", ")}; declared by the pack: ${own.length > 0 ? own.join(", ") : "none"}.${didYouMean(call.name, known)}`,
    location ? { location } : undefined
  );
}

/**
 * What a step's template context takes from its world for `unique`: the world's `unique` member, when it has one (a suite tree's
 * scenario world does). Spread into the context, so a world without it leaves the key out.
 */
export function uniqueOf(world: Readonly<Record<string, unknown>>): { readonly unique?: NonNullable<TemplateRuntimeContext["unique"]> } {
  const unique = world["unique"] as { id?: unknown; int?: unknown } | undefined;
  return typeof unique?.id === "function" && typeof unique.int === "function"
    ? { unique: unique as NonNullable<TemplateRuntimeContext["unique"]> }
    : {};
}

/** `#(unique)`, `#(uniqueInt)` and the same with a name: what the scenario's `unique` makes. */
function uniqueValue(kind: string, name: string | undefined, written: string, ctx: TemplateRuntimeContext): string | number {
  if (ctx.unique === undefined) {
    throw httpStepsError(
      "AM4503",
      `'${ctx.stepLabel}': "#(${written})" needs the scenario's unique values, and this step's world has no \`unique\` member. Run the step on a suite tree node.`,
      ctx.location ? { location: ctx.location } : undefined
    );
  }
  return kind === "unique" ? ctx.unique.id(name) : ctx.unique.int(name);
}

function resolvePath(expr: string, ctx: TemplateRuntimeContext): unknown {
  const locOpt = ctx.location ? { location: ctx.location } : undefined;
  const trimmed = expr.trim();
  const { root, rest } = splitRoot(trimmed);

  if (root === "uuid") {
    return randomUUID();
  }
  if (root === "now") {
    return new Date().toISOString();
  }
  if (UNIQUE_FUNCTIONS.includes(root)) {
    return uniqueValue(root, undefined, trimmed, ctx);
  }
  if (root === "table") {
    if (!ctx.hasTable) {
      throw httpStepsError(
        "AM4505",
        `'${ctx.stepLabel}' expects a step data table for "#(${trimmed})", but the step in the feature file has no table.`,
        locOpt
      );
    }
    if (rest === "") {
      return ctx.table;
    }
    const hit = getPathValue(ctx.table, rest);
    if (!hit.found || hit.value === undefined) {
      throw httpStepsError(
        "AM4503",
        `'${ctx.stepLabel}': "#(${trimmed})" is missing from the step data table.`,
        locOpt
      );
    }
    return hit.value;
  }
  if (root === "docString") {
    if (!ctx.hasDocString) {
      throw httpStepsError(
        "AM4505",
        `'${ctx.stepLabel}' expects a docString for "#(${trimmed})", but the step in the feature file has no docString.`,
        locOpt
      );
    }
    if (rest === "") {
      return ctx.docString;
    }
    const hit = getPathValue(ctx.docString, rest);
    if (!hit.found || hit.value === undefined) {
      throw httpStepsError(
        "AM4503",
        `'${ctx.stepLabel}': "#(${trimmed})" is missing from the step docString.`,
        locOpt
      );
    }
    return hit.value;
  }
  if (root === "env") {
    if (!Object.prototype.hasOwnProperty.call(ctx.env, rest) || ctx.env[rest] === undefined) {
      throw httpStepsError(
        "AM4503",
        `'${ctx.stepLabel}': env key "${rest}" needed by "#(${trimmed})" is not set on this scenario's node.`,
        locOpt
      );
    }
    return ctx.env[rest];
  }
  if (Object.prototype.hasOwnProperty.call(ctx.args, root)) {
    const base = ctx.args[root];
    if (rest === "") {
      return base;
    }
    const hit = getPathValue(base, rest);
    if (!hit.found || hit.value === undefined) {
      throw httpStepsError(
        "AM4503",
        `'${ctx.stepLabel}': "#(${trimmed})" could not be read from argument "${root}".`,
        locOpt
      );
    }
    return hit.value;
  }

  const stored = ctx.getResponse(root);
  if (stored !== undefined) {
    if (rest === "") {
      return stored.response;
    }
    const hit = getPathValue(stored.response, rest);
    if (!hit.found || hit.value === undefined) {
      const origin = stored.stepText ? ` (made by "${stored.stepText}")` : "";
      throw httpStepsError(
        "AM4503",
        `${trimmed} is missing: the '${stored.phrase}' exchange returned ${stored.response.status}${origin}.`,
        locOpt
      );
    }
    return hit.value;
  }

  throw httpStepsError(
    "AM4502",
    `'${ctx.stepLabel}': placeholder "#(${trimmed})" does not match any argument, response slot, or built-in.`,
    locOpt
  );
}

/**
 * The calls' results that came from a secret and are not text (objects, bytes): text is known to the redactor by value.
 * Shared state (D-114), so a value one copy of this package made is known to the other (an ESM and a CJS copy in one
 * process). Weak, so a value is not kept alive by being listed. A shape change raises its version.
 */
const fromSecretState = sharedState<WeakSet<object>>("@autometa/http/secret-values", 1, "@autometa/http");

const fromSecret = (): WeakSet<object> => fromSecretState.getOrCreate(() => new WeakSet());

/** Whether an argument holds a secret: text the redactor would change, or something already made from one. */
function holdsSecret(value: unknown): boolean {
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") {
    // A numeric secret (`e.int().secret()`) is registered as the text it is written as.
    const text = String(value);
    return redact(text) !== text;
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (fromSecret().has(value)) {
    return true;
  }
  if (isBytes(value)) {
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return redactBytes(bytes) !== bytes;
  }
  try {
    const text = JSON.stringify(value);
    return text !== undefined && redact(text) !== text;
  } catch {
    return false;
  }
}

/**
 * The call as a mask names it: the functions and the paths as written (`base64(json(env.TOKEN))`, a path is a name and not
 * a value), and every literal as `…`, since a literal is a value and may be the secret itself.
 */
function maskLabel(expr: PlaceholderExpr): string {
  if (expr.kind === "path") {
    return expr.path;
  }
  if (expr.kind === "literal") {
    return "…";
  }
  return `${expr.name}(${expr.args.map(maskLabel).join(", ")})${expr.rest === "" ? "" : `.${expr.rest}`}`;
}

/**
 * What a call made from a secret is: text (or a number) is registered as a secret under the call's mask label, so the
 * ledger, the failure output and the report mask it by value (a value derived from a secret is not on the list the
 * redactor was given); an object or bytes is remembered, so a later call that turns it into text registers that text.
 */
function keepSecret(result: unknown, call: Extract<PlaceholderExpr, { kind: "call" }>): void {
  if (typeof result === "string" || typeof result === "number" || typeof result === "bigint") {
    const text = String(result);
    if (text.trim().length >= MIN_SECRET_LENGTH) {
      registerSecrets({ [maskLabel(call)]: text });
    }
  } else if (typeof result === "object" && result !== null) {
    fromSecret().add(result);
    // Every piece of text in it is registered, so it is masked wherever it is written out: in a body, a ledger or a report.
    registerLeaves(result, maskLabel(call), new Set(), 0);
  }
}

/** The depth after which the leaves of an object a call made are no longer walked (a chain this long is not a real value). */
const MAX_LEAF_DEPTH = 32;

function registerLeaves(value: unknown, label: string, seen: Set<object>, depth: number): void {
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    const text = String(value);
    if (text.trim().length >= MIN_SECRET_LENGTH) {
      registerSecrets({ [label]: text });
    }
    return;
  }
  if (typeof value !== "object" || value === null || isBytes(value) || seen.has(value) || depth > MAX_LEAF_DEPTH) {
    return;
  }
  seen.add(value);
  for (const entry of Object.values(value)) {
    registerLeaves(entry, label, seen, depth + 1);
  }
}

/** An object that came from a secret, written into text: the text is a secret too, so implicit and explicit conversion mask alike. */
function registerWritten(text: string, label: string): void {
  if (text.trim().length >= MIN_SECRET_LENGTH) {
    registerSecrets({ [label]: text });
  }
}

/**
 * `#(unique(...))` and `#(uniqueInt(...))` take one name written as text, or none, and no property path: the name is
 * written in place, since a path or a number would be a value only a run could know. Checked where a step is written and
 * again where a template is only read at run time (a technical step, a payload file), so both refuse the same forms.
 */
function refuseBadUniqueCall(
  call: Extract<PlaceholderExpr, { kind: "call" }>,
  stepLabel: string,
  locOpt: { location: NonNullable<TemplateRuntimeContext["location"]> } | undefined
): void {
  if (call.rest !== "" || call.args.length > 1 || (call.args[0] !== undefined && !isNameLiteral(call.args[0]))) {
    throw httpStepsError(
      "AM4502",
      `'${stepLabel}': "#(${call.source})": ${call.name} takes one name, written as text, such as #(${call.name}('order')), or none.`,
      locOpt
    );
  }
}

function evaluateCall(call: Extract<PlaceholderExpr, { kind: "call" }>, ctx: TemplateRuntimeContext): unknown {
  if (!isBuiltIn(call.name) && customFunction(ctx.functions, call.name) === undefined) {
    throw unknownFunction(call, ctx.stepLabel, ctx.functions, ctx.location);
  }
  if (UNIQUE_FUNCTIONS.includes(call.name)) {
    refuseBadUniqueCall(call, ctx.stepLabel, ctx.location ? { location: ctx.location } : undefined);
  }
  // A function is handed values, not markers: a cell that said `#null` is `null`, and one that said `#notpresent` is `undefined`.
  const args = call.args.map((arg) => plainValue(evaluate(arg, ctx)));
  const locOpt = ctx.location ? { location: ctx.location } : undefined;

  let result: unknown;
  try {
    if (call.name === FILE_FUNCTION) {
      result = readFileFunction(args, ctx);
    } else if (UNIQUE_FUNCTIONS.includes(call.name)) {
      const name = args[0];
      result = uniqueValue(call.name, typeof name === "string" ? name : undefined, call.source, ctx);
    } else {
      result = runFunction(call.name, args, ctx.functions);
    }
  } catch (error) {
    if (error instanceof HttpStepsError) {
      throw error;
    }
    throw httpStepsError(
      "AM4510",
      `'${ctx.stepLabel}': function "${call.name}" failed in "#(${call.source})": ${error instanceof Error ? error.message : String(error)}`,
      { ...locOpt, cause: error }
    );
  }

  const secret = call.name !== FILE_FUNCTION && args.some(holdsSecret);
  if (secret) {
    keepSecret(result, call);
  }
  if (call.rest === "") {
    return result;
  }
  const hit = getPathValue(result, call.rest);
  if (!hit.found || hit.value === undefined) {
    throw httpStepsError("AM4503", `'${ctx.stepLabel}': "#(${call.source})" has nothing at "${call.rest}".`, locOpt);
  }
  if (secret) {
    keepSecret(hit.value, call);
  }
  return hit.value;
}

function readFileFunction(args: readonly unknown[], ctx: TemplateRuntimeContext): unknown {
  if (args.length !== 1) {
    throw new Error(`file takes 1 argument, got ${args.length}.`);
  }
  const [name] = args;
  if (typeof name !== "string" || name.trim() === "") {
    throw new Error(`file takes the name of a payload file as text, such as file('order.json').`);
  }
  if (ctx.readFile === undefined) {
    throw new Error(`file('${name}') needs steps that read payload files, and this one has no payload folder.`);
  }
  return ctx.readFile(name.trim(), ctx);
}

function evaluate(parsed: PlaceholderExpr, ctx: TemplateRuntimeContext): unknown {
  if (parsed.kind === "literal") {
    return parsed.value;
  }
  if (parsed.kind === "path") {
    return resolvePath(parsed.path, ctx);
  }
  return evaluateCall(parsed, ctx);
}

export function resolvePlaceholder(expr: string, ctx: TemplateRuntimeContext): unknown {
  const tokens = scanTemplate(`#(${expr})`, ctx.location ? { stepLabel: ctx.stepLabel, location: ctx.location } : { stepLabel: ctx.stepLabel });
  const token = tokens[0];
  if (tokens.length !== 1 || token?.kind !== "placeholder") {
    throw httpStepsError("AM4502", `'${ctx.stepLabel}': "${expr}" is not one placeholder.`, ctx.location ? { location: ctx.location } : undefined);
  }
  return evaluate(token.parsed, ctx);
}

/** A whole-string placeholder: what it is written as and the root of its path (none for a call or a literal). */
export interface WholePlaceholder {
  readonly expr: string;
  readonly root: string | undefined;
}

export function isWholePlaceholder(text: string, site?: TemplateSite): WholePlaceholder | undefined {
  const tokens = scanTemplate(text, site);
  const token = tokens[0];
  if (tokens.length === 1 && token?.kind === "placeholder") {
    return { expr: token.expr, root: token.parsed.kind === "path" ? splitRoot(token.parsed.path).root : undefined };
  }
  return undefined;
}

export function resolveTemplateString(text: string, ctx: TemplateRuntimeContext): unknown {
  const tokens = scanTemplate(text, ctx.location ? { stepLabel: ctx.stepLabel, location: ctx.location } : { stepLabel: ctx.stepLabel });
  const only = tokens[0];
  if (tokens.length === 1 && only?.kind === "placeholder") {
    return evaluate(only.parsed, ctx);
  }
  if (tokens.every((token) => token.kind === "text")) {
    return tokens.map((token) => token.value).join("");
  }
  return tokens
    .map((token) => {
      if (token.kind === "text") {
        return token.value;
      }
      const evaluated = evaluate(token.parsed, ctx);
      if (isAbsent(evaluated)) {
        throw httpStepsError(
          "AM4503",
          `'${ctx.stepLabel}': "#(${token.expr})" is not there (#notpresent), so it cannot go inside text. Use it as the whole value, or give it a value.`,
          ctx.location ? { location: ctx.location } : undefined
        );
      }
      // Text is made of values: the null marker is the word `null`, as it is in the JSON of `json(...)`.
      const val = plainValue(evaluated);
      if (token.parsed.kind === "call" && isBytes(val)) {
        throw httpStepsError(
          "AM4510",
          `'${ctx.stepLabel}': "#(${token.expr})" makes bytes, which cannot go inside text. Write base64(...) around it, or use it as the whole value.`,
          ctx.location ? { location: ctx.location } : undefined
        );
      }
      if (typeof val === "object" && val !== null) {
        const text = JSON.stringify(val);
        if (token.parsed.kind === "call" && fromSecret().has(val)) {
          registerWritten(text, maskLabel(token.parsed));
        }
        return text;
      }
      return String(val);
    })
    .join("");
}

/**
 * Reads the markers of a value that was written, and resolves nothing: `#null` and `#notpresent` become values of their
 * own, `\\#null` the text, in every string of an object or an array. For a JSON doc string, read once when it is parsed.
 */
export function readWrittenMarkers(value: unknown): unknown {
  if (typeof value === "string") {
    return readMarker(value);
  }
  if (Array.isArray(value)) {
    return value.map(readWrittenMarkers);
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, readWrittenMarkers(entry)]));
  }
  return value;
}

function walkTemplate(value: unknown, ctx: TemplateRuntimeContext, readMarkers: boolean): unknown {
  if (typeof value === "string") {
    if (readMarkers) {
      // A text that is written as a marker is one, and is read here, where it is written: `#null` and `#notpresent` are
      // values of their own from now on, and `\#null` is the text. What a placeholder makes is never read.
      const marker = readMarker(value);
      if (marker !== value) {
        return marker;
      }
    }
    return resolveTemplateString(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => walkTemplate(item, ctx, readMarkers));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = walkTemplate(entry, ctx, readMarkers);
    }
    return out;
  }
  return value;
}

/**
 * Resolves the placeholders of a value that was written for a request (a mapping's `body`, a JSON doc string, a `.json`
 * file) and reads its markers, once, where they are written: a text that is exactly `#null` is the null marker, one that is
 * exactly `#notpresent` is `absent`, and `\#null` and `\#notpresent` are those words as text. Only a text that is written
 * is read: what a placeholder makes (an argument, an environment value, a response field) is a value, and is never
 * a marker. {@link finishRequestValue} turns the markers into what the request sends.
 */
export function resolveTemplate(value: unknown, ctx: TemplateRuntimeContext): unknown {
  return walkTemplate(value, ctx, true);
}

/** Resolves the placeholders of a value and reads no marker: for text that is a value already, such as the cell of a table. */
export function resolveTemplateValues(value: unknown, ctx: TemplateRuntimeContext): unknown {
  return walkTemplate(value, ctx, false);
}

/**
 * The last step of every request value, after its placeholders are resolved and a step table is merged in: the null marker
 * is sent as `null`, and `absent` (what `#notpresent` is, and what a function in a placeholder may answer with) leaves a
 * key or an array element out. Texts are not read: a text is a text. A whole value that is absent is no value at all
 * (`undefined`). What it is given is not changed.
 */
export function finishRequestValue(value: unknown): unknown {
  return plainValue(value);
}
