import { randomUUID } from "node:crypto";
import type { HTTPResponse } from "../http-response";
import { didYouMean, httpStepsError } from "./errors";
import { getPathValue } from "./fields";

const RESERVED_ROOTS = new Set(["uuid", "now", "table", "docString", "env"]);

type TemplateToken =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "placeholder"; readonly expr: string };

/**
 * Single-pass scanner for `#(...)` placeholders and `\#(...)` escapes.
 * Scanning character-by-character ensures adjacent placeholders like `#(a)#(b)` never consume
 * each other's delimiter characters.
 */
function scanTemplate(text: string): TemplateToken[] {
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
      const close = text.indexOf(")", i + 2);
      const nestedOpen = text.indexOf("(", i + 2);
      if (close !== -1 && (nestedOpen === -1 || nestedOpen > close)) {
        flushText();
        tokens.push({ kind: "placeholder", expr: text.slice(i + 2, close).trim() });
        i = close + 1;
        continue;
      }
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
  getResponse(key: string): StoredResponseRef | undefined;
  readonly stepLabel: string;
  readonly location?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function extractPlaceholders(value: unknown): string[] {
  const found: string[] = [];
  walkStrings(value, (text) => {
    for (const token of scanTemplate(text)) {
      if (token.kind === "placeholder") {
        found.push(token.expr);
      }
    }
  });
  return found;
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

export function referencesTablePlaceholder(value: unknown): boolean {
  return extractPlaceholders(value).some((expr) => {
    const root = splitRoot(expr).root;
    return root === "table";
  });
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
  const placeholders = extractPlaceholders(value);
  const validRoots = [...RESERVED_ROOTS, ...ctx.argNames, ...ctx.responseKeys];

  for (const expr of placeholders) {
    const locOpt = ctx.location ? { location: ctx.location } : undefined;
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
      continue;
    }
    if ((root === "uuid" || root === "now") && rest !== "") {
      throw httpStepsError(
        "AM4502",
        `'${ctx.stepLabel}': built-in "#(${root})" takes no property path (got "#(${expr})").`,
        locOpt
      );
    }
    if (RESERVED_ROOTS.has(root) || ctx.argNames.has(root) || ctx.responseKeys.has(root)) {
      continue;
    }

    const argsList = ctx.argNames.size > 0 ? [...ctx.argNames].join(", ") : "none";
    const respList = ctx.responseKeys.size > 0 ? [...ctx.responseKeys].join(", ") : "none";
    throw httpStepsError(
      "AM4502",
      `'${ctx.stepLabel}': template uses "#(${expr})", which is unknown. Available args: ${argsList}; responses: ${respList}.${didYouMean(root, validRoots)}`,
      locOpt
    );
  }

  return { envKeys };
}

export function resolvePlaceholder(expr: string, ctx: TemplateRuntimeContext): unknown {
  const locOpt = ctx.location ? { location: ctx.location } : undefined;
  const trimmed = expr.trim();
  const { root, rest } = splitRoot(trimmed);

  if (root === "uuid") {
    return randomUUID();
  }
  if (root === "now") {
    return new Date().toISOString();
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

export function isWholePlaceholder(text: string): string | undefined {
  const tokens = scanTemplate(text);
  if (tokens.length === 1 && tokens[0]?.kind === "placeholder") {
    return tokens[0].expr;
  }
  return undefined;
}

export function resolveTemplateString(text: string, ctx: TemplateRuntimeContext): unknown {
  const tokens = scanTemplate(text);
  if (tokens.length === 1 && tokens[0]?.kind === "placeholder") {
    return resolvePlaceholder(tokens[0].expr, ctx);
  }
  if (tokens.every((token) => token.kind === "text")) {
    return tokens.map((token) => token.value).join("");
  }
  return tokens
    .map((token) => {
      if (token.kind === "text") {
        return token.value;
      }
      const val = resolvePlaceholder(token.expr, ctx);
      return typeof val === "object" && val !== null ? JSON.stringify(val) : String(val);
    })
    .join("");
}

export function resolveTemplate(value: unknown, ctx: TemplateRuntimeContext): unknown {
  if (typeof value === "string") {
    return resolveTemplateString(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, ctx));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = resolveTemplate(entry, ctx);
    }
    return out;
  }
  return value;
}
