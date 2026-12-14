import { sharedState } from "@autometa/errors";

import { HTTPBuilderError } from "./builder-errors";
import type { HTTPRequest } from "./http-request";
import { requestPathname } from "./operation";

/**
 * Masking by name (D-182): a header, a query parameter or a JSON field is masked wherever an exchange is recorded because of
 * what it is called, not because of the value it carries (that is masking by value: the secrets an env declares, which
 * `@autometa/env` handles and which this module never reveals).
 *
 * The names come from scopes, widest first, and the most specific one decides:
 *
 * 1. the **built-in** names: the credential headers and the signed-URL parameters (`X-Goog-Signature`, `sig`, ...);
 * 2. the config's `reporting.mask`, for every client;
 * 3. a client's `mask` (and the `mask` of the clients derived from it);
 * 4. a client's rule with `where`, for the operations it names;
 * 5. the `mask` of one request.
 *
 * A scope can also `reveal` a name that a wider scope masks. Everything here is pure: it reads the config's names from the
 * shared state `@autometa/env` keeps, and imports nothing else, so a client works in a plain script.
 */

/** What a masked value shows as. */
export const MASK = "‹masked›";

/** The query parameters of a signed URL: a credential, so they are masked in every recorded URL without being asked. */
export const BUILT_IN_QUERY_NAMES: readonly string[] = [
  "X-Goog-Signature",
  "X-Goog-Credential",
  "X-Amz-Signature",
  "X-Amz-Credential",
  "X-Amz-Security-Token",
  "sig",
];

/** The headers that carry a credential, masked by name in every exchange (lower case). */
export const CREDENTIAL_HEADER_NAMES: readonly string[] = [
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "api-key",
];

/** Names, by what they name. Header and query names are matched without regard to case; field paths are JSON paths. */
export interface MaskNames {
  /** Header names, such as `"x-session-id"`. */
  readonly headers?: readonly string[];
  /** Query parameter names, such as `"api_token"`. */
  readonly query?: readonly string[];
  /** JSON paths: `data.card.number`, `*` for one level, `**` for any depth (`**.password`). */
  readonly fields?: readonly string[];
}

/** One scope of masking by name: names to mask, names a wider scope masks that this one shows, and the operations it is for. */
export interface MaskScope extends MaskNames {
  /** Names that a wider scope masks and this one shows. Never for a declared secret: that is masked by value. */
  readonly reveal?: MaskNames;
  /**
   * The operations this scope is for: an OpenAPI `operationId` (when the client has a spec) or `"METHOD /path/{param}"`.
   * Without it the scope is the whole client's.
   */
  readonly where?: string | readonly string[];
}

/** What a client's `mask` takes: one scope, or a list of them. */
export type MaskOption = MaskScope | readonly MaskScope[];

/** What the `mask` of one request takes: a scope for that request alone, so no `where`. */
export type RequestMaskScope = Omit<MaskScope, "where">;

export type MaskStage = "builtin" | "config" | "client" | "where" | "request";

const STAGE_ORDER: Record<MaskStage, number> = { builtin: 0, config: 1, client: 2, where: 3, request: 4 };

/** A field path, compiled. */
interface FieldPath {
  readonly source: string;
  readonly segments: readonly string[];
}

interface NormalNames {
  readonly headers: readonly string[];
  readonly query: readonly string[];
  readonly fields: readonly FieldPath[];
}

/** One scope as the client holds it: validated and normalised. Internal; a request carries a list of them. */
export interface MaskLayer {
  readonly stage: MaskStage;
  readonly mask?: NormalNames;
  readonly reveal?: NormalNames;
  readonly where?: readonly string[];
}

/** What a name is, to the scopes that apply: masked, masked by a wider scope and shown by a narrower one, or plain. */
export type MaskDecision = "plain" | "masked" | "revealed";

const fail = (message: string): never => {
  throw new HTTPBuilderError("AM4114", message);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The segments of a JSON field path; a path with an empty segment is refused. */
export function parseFieldPath(source: string): readonly string[] {
  const segments = source.split(".");
  if (source.trim() === "" || segments.some((segment) => segment.trim() === "")) {
    return fail(
      `The mask field path "${source}" is not valid. A path is keys joined by ".", such as "data.card.number", with "*" for one level and "**" for any depth ("**.password").`
    );
  }
  return segments;
}

const namesOf = (value: unknown, where: string, kind: keyof MaskNames): string[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    return fail(`${where}.${kind} takes a list of names (non-empty strings), for example ${where}.${kind}: ["${kind === "fields" ? "**.password" : "x-session-id"}"].`);
  }
  return (value as string[]).map((entry) => entry.trim());
};

const normalNames = (value: unknown, where: string): NormalNames | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    return fail(`${where} takes an object with headers, query and fields lists, for example ${where}: { fields: ["**.password"] }.`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "headers" && key !== "query" && key !== "fields") {
      return fail(`${where} has "${key}", which it does not take. It takes headers, query and fields.`);
    }
  }
  return {
    headers: namesOf(value.headers, where, "headers").map((name) => name.toLowerCase()),
    query: namesOf(value.query, where, "query").map((name) => name.toLowerCase()),
    fields: namesOf(value.fields, where, "fields").map((source) => ({ source, segments: parseFieldPath(source) })),
  };
};

const SCOPE_KEYS = ["headers", "query", "fields", "reveal", "where"] as const;

/** The mask and reveal names that make up a scope's two halves, refusing the names a client must not reveal. */
function scopeLayer(value: unknown, stage: "client" | "request", where: string): MaskLayer {
  if (!isPlainObject(value)) {
    return fail(
      `${where} takes an object, such as { fields: ["**.password"] }, or a list of them. It was given ${value === null ? "null" : typeof value === "object" ? "a list" : typeof value}.`
    );
  }
  for (const key of Object.keys(value)) {
    if (!(SCOPE_KEYS as readonly string[]).includes(key)) {
      return fail(`${where} has "${key}", which it does not take. It takes ${SCOPE_KEYS.join(", ")}.`);
    }
  }
  if (stage === "request" && value.where !== undefined) {
    return fail(`${where} is for one request, so it takes no "where": the request is the operation. Put a rule with "where" on the client.`);
  }
  const wheres = value.where === undefined ? undefined : typeof value.where === "string" ? [value.where] : value.where;
  if (wheres !== undefined && (!Array.isArray(wheres) || wheres.length === 0 || wheres.some((entry) => typeof entry !== "string" || entry.trim() === ""))) {
    return fail(`${where}.where takes an operationId or "METHOD /path/{param}", or a list of them.`);
  }
  const mask = normalNames({ headers: value.headers, query: value.query, fields: value.fields }, where);
  const reveal = normalNames(value.reveal, `${where}.reveal`);
  if (stage === "client" && reveal) {
    const guarded = [
      ...reveal.headers.filter((name) => CREDENTIAL_HEADER_NAMES.includes(name)).map((name) => `the header "${name}"`),
      ...reveal.query.filter((name) => BUILT_IN_QUERY_NAMES.some((builtin) => builtin.toLowerCase() === name)).map((name) => `the query parameter "${name}"`),
    ];
    if (guarded.length > 0) {
      return fail(
        `${where}.reveal names ${guarded.join(" and ")}, which Autometa masks for every exchange because it carries a credential. ` +
          `Only the mask of one request can show it: client.get({ mask: { reveal: { ... } } }).`
      );
    }
  }
  return {
    stage: stage === "client" && wheres !== undefined ? "where" : stage,
    ...(mask ? { mask } : {}),
    ...(reveal ? { reveal } : {}),
    ...(wheres ? { where: (wheres as string[]).map((entry) => entry.trim()) } : {}),
  };
}

/** The layers a client's `mask` makes, validated: `AM4114` for anything that is not a scope or a list of scopes. */
export function clientMaskLayers(option: unknown): MaskLayer[] {
  if (option === undefined || option === null) {
    return [];
  }
  const scopes = Array.isArray(option) ? option : [option];
  return scopes.map((scope, index) => scopeLayer(scope, "client", Array.isArray(option) ? `mask[${index}]` : "mask"));
}

/** The layers the `mask` of one request makes, validated. */
export function requestMaskLayers(option: unknown): MaskLayer[] {
  if (option === undefined || option === null) {
    return [];
  }
  return [scopeLayer(option, "request", "mask")];
}

const BUILT_IN_LAYER: MaskLayer = {
  stage: "builtin",
  mask: {
    headers: CREDENTIAL_HEADER_NAMES,
    query: BUILT_IN_QUERY_NAMES.map((name) => name.toLowerCase()),
    fields: [],
  },
};

interface ConfigNames {
  headers: string[];
  query: string[];
  fields: string[];
}

/** The names the config's `reporting.mask` registered, which `@autometa/env` keeps (shared state: no import of it). */
const configNames = sharedState<ConfigNames>("@autometa/http/mask-names", 1, "@autometa/http");

const configLayer = (): MaskLayer | undefined => {
  const names = configNames.read();
  if (names === undefined || names.headers.length + names.query.length + names.fields.length === 0) {
    return undefined;
  }
  return {
    stage: "config",
    mask: {
      headers: names.headers.map((name) => name.toLowerCase()),
      query: names.query.map((name) => name.toLowerCase()),
      fields: names.fields.map((source) => ({ source, segments: source.split(".") })),
    },
  };
};

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "QUERY", "TRACE", "CONNECT"]);

const normalisePath = (path: string): string => {
  const bare = (path.split(/[?#]/)[0] ?? "").trim().replace(/\/+$/, "");
  return bare.startsWith("/") ? bare : `/${bare}`;
};

const pathPattern = (template: string): RegExp =>
  new RegExp(`^${normalisePath(template).split(/(\{[^/}]+\})/).map((part) => (/^\{[^/}]+\}$/.test(part) ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`);

/** Whether one `where` entry names this request: its operationId, or `METHOD /path/{param}` against its template and its path. */
function matchesWhere(entry: string, request: HTTPRequest<unknown>): boolean {
  const spaced = /^(\S+)\s+(\S.*)$/.exec(entry);
  if (spaced && METHODS.has((spaced[1] ?? "").toUpperCase())) {
    if ((request.method ?? "GET").toUpperCase() !== (spaced[1] ?? "").toUpperCase()) {
      return false;
    }
    const pattern = pathPattern(spaced[2] ?? "");
    const candidates = [request.template, safePathname(request)].filter((path): path is string => path !== undefined);
    return candidates.some((path) => pattern.test(normalisePath(path)));
  }
  return request.operationId !== undefined && request.operationId === entry;
}

const safePathname = (request: HTTPRequest<unknown>): string | undefined => {
  try {
    return requestPathname(request);
  } catch {
    return undefined;
  }
};

const matchesPath = (pattern: readonly string[], path: readonly string[]): boolean => {
  const walk = (at: number, from: number): boolean => {
    if (at === pattern.length) {
      return from === path.length;
    }
    const segment = pattern[at];
    if (segment === "**") {
      for (let to = from; to <= path.length; to += 1) {
        if (walk(at + 1, to)) {
          return true;
        }
      }
      return false;
    }
    if (from >= path.length) {
      return false;
    }
    return (segment === "*" || segment === path[from]) && walk(at + 1, from + 1);
  };
  return walk(0, 0);
};

/** The scopes that apply to one request, and what each name is to them. */
export class Masking {
  constructor(private readonly layers: readonly MaskLayer[]) {}

  /** What a header is, by its name. */
  header(name: string): MaskDecision {
    const lower = name.toLowerCase();
    return this.decide((names) => names.headers.includes(lower));
  }

  /** What a query parameter is, by its name. */
  query(name: string): MaskDecision {
    const lower = name.toLowerCase();
    return this.decide((names) => names.query.includes(lower));
  }

  /** What a JSON field is, by its path from the root (an array adds no segment). */
  field(path: readonly string[]): MaskDecision {
    return this.decide((names) => names.fields.some((field) => matchesPath(field.segments, path)));
  }

  /** Whether any scope names a JSON field, so a body needs reading at all. */
  get hasFields(): boolean {
    return this.layers.some((layer) => (layer.mask?.fields.length ?? 0) > 0 || (layer.reveal?.fields.length ?? 0) > 0);
  }

  /** The header names, of those given, that are masked: what a hop to another origin must not carry. */
  maskedHeaders(names: Iterable<string>): string[] {
    return [...names].filter((name) => this.header(name) === "masked");
  }

  private decide(has: (names: NormalNames) => boolean): MaskDecision {
    let decision: MaskDecision = "plain";
    for (const layer of this.layers) {
      // Within one scope a mask beats a reveal: the safe reading of a scope that says both.
      if (layer.reveal && has(layer.reveal) && decision === "masked") {
        decision = "revealed";
      }
      if (layer.mask && has(layer.mask)) {
        decision = "masked";
      }
    }
    return decision;
  }
}

/**
 * The masking that applies to a request: the built-in names, the config's, then the client's and the request's own scopes
 * in order of how specific they are (a `where` rule counts only when it names this request).
 */
export function maskingFor(request: HTTPRequest<unknown> | undefined): Masking {
  const own = (request?.masking ?? []).filter((layer) => layer.where === undefined || (request !== undefined && layer.where.some((entry) => matchesWhere(entry, request))));
  const layers = [BUILT_IN_LAYER, configLayer(), ...own].filter((layer): layer is MaskLayer => layer !== undefined);
  // Stable: scopes of one stage stay in the order they were written and derived.
  return new Masking(layers.map((layer, index) => ({ layer, index })).sort((a, b) => STAGE_ORDER[a.layer.stage] - STAGE_ORDER[b.layer.stage] || a.index - b.index).map(({ layer }) => layer));
}

/** True when any scope on the request is a rule with `where`, so the client needs to know the operation. */
export const needsOperation = (layers: readonly MaskLayer[] | undefined): boolean => (layers ?? []).some((layer) => layer.where !== undefined);

const decoded = (value: string): string => {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
};

const QUERY_PAIR = /([?&])([^=&#\s"'<>?;]+)=([^&#\s"'<>]*)/g;

/**
 * The text with the value of every masked query parameter in it replaced by the mask, wherever a URL appears in it (a
 * message, a header, a rendering of an exchange). Everything else, the other parameters, the path, the fragment, is as it was.
 * The names of parameters a scope revealed go to `hits`.
 */
export function maskQueryText(text: string, masking: Masking, hits?: Set<string>): string {
  if (!text.includes("=") || !/[?&]/.test(text)) {
    return text;
  }
  return text.replace(QUERY_PAIR, (whole: string, separator: string, rawName: string) => {
    const name = decoded(rawName);
    const decision = masking.query(name);
    if (decision === "masked") {
      return `${separator}${rawName}=${MASK}`;
    }
    if (decision === "revealed") {
      hits?.add(name);
    }
    return whole;
  });
}

const MAX_DEPTH = 500;

const walkJson = (
  value: unknown,
  path: readonly string[],
  masking: Masking,
  hits: Set<string> | undefined,
  ancestors: WeakSet<object>,
  depth: number
): unknown => {
  if (typeof value !== "object" || value === null || depth > MAX_DEPTH || ancestors.has(value)) {
    return value;
  }
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const masked = value.map((inner) => walkJson(inner, path, masking, hits, ancestors, depth + 1));
      return masked.some((inner, at) => inner !== value[at]) ? masked : value;
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, inner] of Object.entries(value)) {
      const here = [...path, key];
      const decision = masking.field(here);
      let next: unknown;
      if (decision === "masked") {
        next = MASK;
      } else {
        if (decision === "revealed") {
          hits?.add(here.join("."));
        }
        next = walkJson(inner, here, masking, hits, ancestors, depth + 1);
      }
      if (next !== inner) {
        copy ??= { ...(value as Record<string, unknown>) };
        copy[key] = next;
      }
    }
    return copy ?? value;
  } finally {
    ancestors.delete(value);
  }
};

/**
 * A copy of a JSON value with every field a scope masks replaced by the mask, or the value itself when none is. A masked
 * field's whole subtree is replaced. The original is never changed, so the test still receives what the server sent.
 * The paths of fields a scope revealed go to `hits`.
 */
export function maskJsonFields(value: unknown, masking: Masking, hits?: Set<string>): unknown {
  return masking.hasFields ? walkJson(value, [], masking, hits, new WeakSet(), 0) : value;
}

/** The text of a JSON body with its masked fields replaced, or the text itself when it is not JSON or nothing in it is masked. */
export function maskJsonText(text: string, masking: Masking, hits?: Set<string>): string {
  if (!masking.hasFields) {
    return text;
  }
  const start = text.trimStart()[0];
  if (start !== "{" && start !== "[") {
    return text;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const masked = walkJson(parsed, [], masking, hits, new WeakSet(), 0);
    return masked === parsed ? text : JSON.stringify(masked);
  } catch {
    return text;
  }
}

/** What the scopes of a request showed that a wider scope masks, by name: never a value. */
export interface RevealedNames {
  headers?: string[];
  query?: string[];
  fields?: string[];
}

const sorted = (names: Set<string>): string[] => [...names].sort();

/**
 * The names a scope of this exchange revealed, among those it holds: request and response headers, query parameters, and the
 * fields of JSON request and response bodies. `undefined` when nothing was. This is what the report marks "shown by rule".
 */
export function revealedBy(
  request: HTTPRequest<unknown>,
  response?: { readonly headers?: Readonly<Record<string, unknown>>; readonly data?: unknown }
): RevealedNames | undefined {
  const masking = maskingFor(request);
  const headers = new Set<string>();
  for (const name of [...Object.keys(request.headers ?? {}), ...Object.keys(response?.headers ?? {})]) {
    if (masking.header(name) === "revealed") {
      headers.add(name.toLowerCase());
    }
  }
  const query = new Set<string>();
  for (const name of Object.keys(request.params ?? {})) {
    if (masking.query(name) === "revealed") {
      query.add(name);
    }
  }
  const fields = new Set<string>();
  for (const body of [request.data, response?.data]) {
    if (typeof body === "string") {
      maskJsonText(body, masking, fields);
    } else {
      maskJsonFields(body, masking, fields);
    }
  }
  const found: RevealedNames = {
    ...(headers.size > 0 ? { headers: sorted(headers) } : {}),
    ...(query.size > 0 ? { query: sorted(query) } : {}),
    ...(fields.size > 0 ? { fields: sorted(fields) } : {}),
  };
  return Object.keys(found).length > 0 ? found : undefined;
}

/** How a note reads: `header x-session-id, body field password`. */
export function describeRevealed(revealed: RevealedNames): string {
  return [
    ...(revealed.headers ?? []).map((name) => `header ${name}`),
    ...(revealed.query ?? []).map((name) => `query ${name}`),
    ...(revealed.fields ?? []).map((path) => `body field ${path}`),
  ].join(", ");
}

/**
 * The text with the value of every query parameter masked that the scopes of `request` (and the built-in names and the
 * config's) mask: for a log line or a message of your own that shows a URL.
 *
 * ```ts
 * console.log(maskQueryInText(request.fullUrl, request));
 * ```
 */
export function maskQueryInText(text: string, request?: HTTPRequest<unknown>): string {
  return maskQueryText(text, maskingFor(request));
}
