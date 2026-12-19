import { is, type StandardSchemaLike } from "@autometa/assertions";
import { isAbsent, isNullMarker } from "@autometa/gherkin";
import { didYouMean, httpStepsError } from "./errors";
import { tableForMatchers } from "./tables";
import { isWholePlaceholder, resolveTemplateString, type TemplateRuntimeContext } from "./templates";

const JEST_ASYMMETRIC = Symbol.for("jest.asymmetricMatcher");

const BUILT_IN_MARKER_NAMES = [
  "#string",
  "#number",
  "#boolean",
  "#array",
  "#object",
  "#notnull",
  "#null",
  "#uuid",
  "#email",
  "#url",
  "#json",
  "#ignore",
  "#present",
  "#notpresent",
  "#regex",
  "#[]",
  "#schema",
] as const;

export interface MatcherRuntimeDef {
  check(actual: unknown, ...args: unknown[]): unknown;
}

export interface MarkerStaticContext {
  readonly schemas?: Readonly<Record<string, StandardSchemaLike>>;
  readonly stepLabel: string;
  readonly location?: string;
}

export interface MarkerRuntimeContext extends MarkerStaticContext {
  readonly nodeMatchers?: Readonly<Record<string, MatcherRuntimeDef>>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  if (JEST_ASYMMETRIC in value) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function plainObjectMatcher(): unknown {
  return {
    $$typeof: JEST_ASYMMETRIC,
    asymmetricMatch(actual: unknown): boolean {
      return typeof actual === "object" && actual !== null && !Array.isArray(actual);
    },
    toString(): string {
      return "PlainObject";
    },
    toAsymmetricMatcher(): string {
      return "PlainObject";
    },
  };
}

function nodeMatcherAsymmetric(name: string, def: MatcherRuntimeDef, stepLabel: string, location?: string): unknown {
  const locOpt = location ? { location } : undefined;
  return {
    $$typeof: JEST_ASYMMETRIC,
    asymmetricMatch(actual: unknown): boolean {
      const outcome = def.check(actual);
      if (
        typeof outcome === "object" &&
        outcome !== null &&
        typeof (outcome as PromiseLike<unknown>).then === "function"
      ) {
        (outcome as PromiseLike<unknown>).then(undefined, () => undefined);
        throw httpStepsError(
          "AM4504",
          `'${stepLabel}': marker "#${name}" calls an asynchronous node matcher inside an expected payload, which must be synchronous. Use a "check" escape with ensure(value).${name}() instead.`,
          locOpt
        );
      }
      return Boolean((outcome as { pass?: unknown } | null)?.pass === true);
    },
    toString(): string {
      return `${name}()`;
    },
    toAsymmetricMatcher(): string {
      return `${name}()`;
    },
  };
}

function isMarkerStaticPass(): { readonly customMatchers: Set<string> } {
  return { customMatchers: new Set<string>() };
}

function parseArrayMarker(
  raw: string,
  innerParser: (sub: string) => unknown,
  stepLabel: string,
  location?: string
): unknown {
  const locOpt = location ? { location } : undefined;
  const match = /^#\[(\d*)\](?:\s+(.+))?$/.exec(raw);
  if (!match) {
    throw httpStepsError(
      "AM4504",
      `'${stepLabel}': invalid array marker "${raw}". Use "#[]", "#[2]", or "#[] #string".`,
      locOpt
    );
  }
  const lengthRaw = match[1] ?? "";
  const elementRaw = match[2]?.trim();
  const length = lengthRaw === "" ? undefined : Number.parseInt(lengthRaw, 10);
  const elementMatcher = elementRaw ? innerParser(elementRaw) : undefined;
  return length !== undefined
    ? is.arrayOf(elementMatcher, { length })
    : is.arrayOf(elementMatcher);
}

/** A text that starts with one or more backslashes and then `#`: an escaped `#`, never a matcher. */
const ESCAPED_HASH = /^\\+#/u;

function parseMarkerToken(
  token: string,
  mode: "validate" | "runtime",
  ctx: MarkerRuntimeContext,
  customMatchers: Set<string>
): unknown {
  const locOpt = ctx.location ? { location: ctx.location } : undefined;

  if (ESCAPED_HASH.test(token)) {
    // Each backslash before `#` is one level of escape, as in a table cell: one is taken off, so `\#null` is the text
    // `#null` and `\\#null` is the text `\#null`.
    return token.slice(1);
  }
  if (!token.startsWith("#")) {
    return token;
  }

  // Karate JS predicates are intentionally disallowed (design §5.1).
  if (token.startsWith("#?")) {
    throw httpStepsError(
      "AM4504",
      `'${ctx.stepLabel}': marker "${token}" uses "#?" JavaScript predicates, which are not supported. Register a node matcher with defineMatcher(...) and write "#<name>", or use a "check" escape.`,
      locOpt
    );
  }

  // Optional/nullable modifier: ##string, ##uuid, ##schema Foo, etc.
  if (token.startsWith("##")) {
    const rest = token.slice(2).trim();
    if (rest === "" || rest === "ignore" || rest === "present" || rest === "notpresent") {
      throw httpStepsError(
        "AM4504",
        `'${ctx.stepLabel}': invalid optional marker "${token}". Write a type or format after "##", such as "##string" or "##uuid".`,
        locOpt
      );
    }
    const inner = parseMarkerToken(`#${rest}`, mode, ctx, customMatchers);
    return is.optional(is.nullable(inner));
  }

  switch (token) {
    case "#string":
      return is.any(String);
    case "#number":
      return is.any(Number);
    case "#boolean":
      return is.any(Boolean);
    case "#array":
      return is.any(Array);
    case "#object":
      return plainObjectMatcher();
    case "#notnull":
      return is.anything();
    case "#null":
      return null;
    case "#uuid":
      return is.toBeUUID();
    case "#email":
      return is.toBeEmail();
    case "#url":
      return is.toBeURL();
    case "#json":
      return is.toBeJSON();
    case "#ignore":
      return is.ignored();
    case "#present":
      return is.present();
    case "#notpresent":
      return is.absent();
    default:
      break;
  }

  if (token.startsWith("#regex")) {
    const pattern = token.slice("#regex".length).trim();
    if (pattern === "") {
      throw httpStepsError(
        "AM4504",
        `'${ctx.stepLabel}': "${token}" requires a regular expression pattern, e.g. "#regex ord_.+".`,
        locOpt
      );
    }
    try {
      const regex = new RegExp(pattern);
      return is.stringMatching(regex);
    } catch (error) {
      throw httpStepsError(
        "AM4504",
        `'${ctx.stepLabel}': invalid regular expression in "${token}": ${error instanceof Error ? error.message : String(error)}`,
        { ...locOpt, cause: error }
      );
    }
  }

  if (token.startsWith("#[")) {
    return parseArrayMarker(
      token,
      (sub) => parseMarkerToken(sub, mode, ctx, customMatchers),
      ctx.stepLabel,
      ctx.location
    );
  }

  if (token.startsWith("#schema")) {
    const schemaName = token.slice("#schema".length).trim();
    if (schemaName === "") {
      throw httpStepsError(
        "AM4504",
        `'${ctx.stepLabel}': "${token}" requires a schema name from the mapping's "schemas" option, e.g. "#schema Order".`,
        locOpt
      );
    }
    const schema = ctx.schemas?.[schemaName];
    if (!schema) {
      const available = Object.keys(ctx.schemas ?? {});
      throw httpStepsError(
        "AM4504",
        `'${ctx.stepLabel}': unknown schema "${schemaName}" in "${token}".${
          available.length > 0 ? ` Registered schemas: ${available.join(", ")}.` : " Register schemas in defineHttpSteps(..., { schemas: { ... } })."
        }${didYouMean(schemaName, available)}`,
        locOpt
      );
    }
    return is.schema(schema);
  }

  // Plain identifier `#<name>`: candidate node matcher registered via defineMatcher(...).
  if (/^#[A-Za-z_$][A-Za-z0-9_$]*$/.test(token)) {
    const matcherName = token.slice(1);
    customMatchers.add(matcherName);
    if (mode === "validate") {
      // Static pass defers verifying custom node matchers until PACK_ON_ATTACH / runtime so unanchored packs can use them.
      return token;
    }
    const def = ctx.nodeMatchers?.[matcherName];
    if (!def) {
      const allSuggestions = [
        ...BUILT_IN_MARKER_NAMES,
        ...Object.keys(ctx.nodeMatchers ?? {}).map((name) => `#${name}`),
      ];
      throw httpStepsError(
        "AM4504",
        `'${ctx.stepLabel}': "${token}" is not a built-in marker or a matcher on this node.${didYouMean(token, allSuggestions)}`,
        locOpt
      );
    }
    return nodeMatcherAsymmetric(matcherName, def, ctx.stepLabel, ctx.location);
  }

  const allSuggestions = [
    ...BUILT_IN_MARKER_NAMES,
    ...Object.keys(ctx.nodeMatchers ?? {}).map((name) => `#${name}`),
  ];
  throw httpStepsError(
    "AM4504",
    `'${ctx.stepLabel}': "${token}" is not a valid marker.${didYouMean(token, allSuggestions)} Use "\\#" for a literal leading "#".`,
    locOpt
  );
}

export function validateStaticMarkers(
  value: unknown,
  ctx: MarkerStaticContext
): { readonly customMatchers: readonly string[] } {
  const state = isMarkerStaticPass();
  walkMarkerStrings(value, (token) => {
    if (token.startsWith("#(") || token.startsWith("\\#(")) {
      return;
    }
    if (token.startsWith("#") || token.startsWith("\\#")) {
      parseMarkerToken(token, "validate", ctx, state.customMatchers);
    }
  });
  return { customMatchers: [...state.customMatchers] };
}

function walkMarkerStrings(value: unknown, visit: (token: string) => void): void {
  if (typeof value === "string") {
    visit(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walkMarkerStrings(item, visit);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const entry of Object.values(value)) {
      walkMarkerStrings(entry, visit);
    }
  }
}

export function parseMarker(token: string, ctx: MarkerRuntimeContext): unknown {
  return parseMarkerToken(token, "runtime", ctx, new Set());
}

export function compileExpectedTemplate(
  value: unknown,
  mode: "matches" | "contains",
  templateCtx: TemplateRuntimeContext,
  markerCtx: MarkerRuntimeContext
): unknown {
  // A marker that arrives as a value (a table read once) means what it was written as: `null`, or a key that is not there.
  if (isNullMarker(value)) {
    return null;
  }
  if (isAbsent(value)) {
    return parseMarker("#notpresent", markerCtx);
  }
  if (typeof value === "string") {
    const whole = isWholePlaceholder(value, { stepLabel: templateCtx.stepLabel, ...(templateCtx.location ? { location: templateCtx.location } : {}) });
    if (whole !== undefined) {
      // A call is never a table or a doc string: what it makes is a value, and stays literal like any other.
      if (whole.root === "table" || whole.root === "docString") {
        // Feature tables and docStrings can contain markers such as `#uuid` or nested `#(...)` values. A table value
        // carries its `#null` and `#notpresent` cells as values: the matchers read them as the words they were written as.
        const resolved = resolveTemplateString(value, templateCtx);
        return compileExpectedTemplate(whole.root === "table" ? tableForMatchers(resolved) : resolved, mode, templateCtx, markerCtx);
      }
      // Values resolved from args, env, or earlier responses stay literal and are never re-parsed as markers.
      return resolveTemplateString(value, templateCtx);
    }
    if (ESCAPED_HASH.test(value) && !value.startsWith("\\#(")) {
      return parseMarker(value, markerCtx);
    }
    if (value.startsWith("#(") || value.startsWith("\\#(")) {
      return resolveTemplateString(value, templateCtx);
    }
    if (value.startsWith("#")) {
      return parseMarker(value, markerCtx);
    }
    return resolveTemplateString(value, templateCtx);
  }

  if (Array.isArray(value)) {
    const items = value.map((item) => compileExpectedTemplate(item, mode, templateCtx, markerCtx));
    if (mode === "contains") {
      // Empty `[]` under `contains` matches any array (avoid ArrayContaining([]) which accepts non-arrays).
      return items.length === 0 ? is.any(Array) : is.arrayContaining(items);
    }
    return items;
  }

  if (isPlainObject(value)) {
    const compiled: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      compiled[key] = compileExpectedTemplate(entry, mode, templateCtx, markerCtx);
    }
    return mode === "contains" ? is.objectContaining(compiled) : compiled;
  }

  return value;
}

export { BUILT_IN_MARKER_NAMES };
