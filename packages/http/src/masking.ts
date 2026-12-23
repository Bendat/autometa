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

/**
 * The query parameters that carry a credential, masked in every recorded URL without being asked: a signed URL's (`sig`, the
 * `X-Goog-` and `X-Amz-` ones, CloudFront's `Signature` and `Policy`), a resumable upload's session id (`upload_id`, which
 * lets anyone holding the URL upload) and an OAuth bearer token in the query (`access_token`, RFC 6750). A bare `key` is not
 * here: too generic to mask by default; a config's `reporting.mask` names it.
 */
export const BUILT_IN_QUERY_NAMES: readonly string[] = [
  "X-Goog-Signature",
  "X-Goog-Credential",
  "X-Amz-Signature",
  "X-Amz-Credential",
  "X-Amz-Security-Token",
  "sig",
  "Signature",
  "Policy",
  "upload_id",
  "access_token",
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

/** The path of a URL or template without its query and fragment, trimmed, with no trailing slash and one leading one. */
const normalisePath = (path: string): string => {
  let end = path.length;
  for (let at = 0; at < path.length; at += 1) {
    if (path[at] === "?" || path[at] === "#") {
      end = at;
      break;
    }
  }
  let bare = path.slice(0, end).trim();
  while (bare.endsWith("/")) {
    bare = bare.slice(0, -1);
  }
  return bare.startsWith("/") ? bare : `/${bare}`;
};

/**
 * One part of a template segment: text that must be there as written, or a `{param}` that is any non-empty text. Found by
 * scanning, so no input can make it slow.
 */
type SegmentPart = { readonly literal: string } | { readonly param: true };

const segmentParts = (segment: string): SegmentPart[] => {
  const parts: SegmentPart[] = [];
  let literal = "";
  // The next `{` and `}` after the scan position, kept between steps so that no character is searched for twice.
  let nextClose = -2;
  let nextOpen = -2;
  let at = 0;
  while (at < segment.length) {
    let param = false;
    let end = at;
    if (segment[at] === "{") {
      if (nextClose !== -1 && nextClose <= at) {
        nextClose = segment.indexOf("}", at + 1);
      }
      if (nextOpen !== -1 && nextOpen <= at) {
        nextOpen = segment.indexOf("{", at + 1);
      }
      // `{name}`: a name with something in it, and no `{` inside it.
      if (nextClose > at + 1 && (nextOpen === -1 || nextOpen > nextClose)) {
        param = true;
        end = nextClose;
      }
    }
    if (param) {
      if (literal !== "") {
        parts.push({ literal });
        literal = "";
      }
      parts.push({ param: true });
    } else {
      literal += segment[at];
    }
    at = end + 1;
  }
  if (literal !== "") {
    parts.push({ literal });
  }
  return parts;
};

/** Whether one path segment fits the parts of a template segment, in time proportional to the product of their sizes' sum. */
const segmentFits = (parts: readonly SegmentPart[], segment: string): boolean => {
  // `reach[i]` says the first `i` characters of the segment can be matched by the parts so far.
  let reach: boolean[] = [true, ...Array.from({ length: segment.length }, () => false)];
  for (const part of parts) {
    const after: boolean[] = Array.from({ length: segment.length + 1 }, () => false);
    if ("literal" in part) {
      for (let from = 0; from <= segment.length - part.literal.length; from += 1) {
        if (reach[from] === true && segment.startsWith(part.literal, from)) {
          after[from + part.literal.length] = true;
        }
      }
    } else {
      let seen = false;
      for (let to = 1; to <= segment.length; to += 1) {
        seen ||= reach[to - 1] === true;
        after[to] = seen;
      }
    }
    reach = after;
  }
  return reach[segment.length] === true;
};

/** Whether a path fits a template: the same segments, each `{param}` standing for any non-empty text. */
const pathFits = (template: readonly SegmentPart[][], path: string): boolean => {
  const segments = path.split("/");
  return segments.length === template.length && template.every((parts, at) => segmentFits(parts, segments[at] ?? ""));
};

/** The method and path of a `where` entry written `METHOD /path`, found by scanning; `undefined` for an operationId. */
const methodAndPath = (entry: string): { method: string; path: string } | undefined => {
  const trimmed = entry.trimStart();
  let end = 0;
  while (end < trimmed.length && !/\s/.test(trimmed[end] as string)) {
    end += 1;
  }
  const method = trimmed.slice(0, end).toUpperCase();
  const path = trimmed.slice(end).trim();
  return METHODS.has(method) && path !== "" ? { method, path } : undefined;
};

/** Whether one `where` entry names this request: its operationId, or `METHOD /path/{param}` against its template and its path. */
function matchesWhere(entry: string, request: HTTPRequest<unknown>): boolean {
  const written = methodAndPath(entry);
  if (written) {
    if ((request.method ?? "GET").toUpperCase() !== written.method) {
      return false;
    }
    const template = normalisePath(written.path).split("/").map(segmentParts);
    const candidates = [request.template, safePathname(request)].filter((path): path is string => path !== undefined);
    return candidates.some((path) => pathFits(template, normalisePath(path)));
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

/**
 * The places a glob can be in after some keys of a path: `3` means its first three segments are matched. `**` matches any
 * number of keys, none too, so a place on a `**` is also a place past it.
 */
const withSkips = (segments: readonly string[], places: readonly number[]): number[] => {
  const found = new Set<number>();
  for (const start of places) {
    let at = start;
    found.add(at);
    while (segments[at] === "**" && !found.has(at + 1)) {
      at += 1;
      found.add(at);
    }
  }
  return [...found];
};

/** The places a glob can be in after one more key. */
const advance = (segments: readonly string[], places: readonly number[], key: string, work: { count: number }): number[] => {
  const next: number[] = [];
  for (const at of places) {
    work.count += 1;
    const segment = segments[at];
    if (segment === "**") {
      next.push(at);
    } else if (segment !== undefined && (segment === "*" || segment === key)) {
      next.push(at + 1);
    }
  }
  return withSkips(segments, next);
};

/**
 * Where every field glob of a request stands at one point of a walk down a JSON body: the keys so far, as the places each glob
 * can be in. Going one key deeper costs the length of the globs, however deep the body is, so a walk is linear in the body.
 */
export class FieldCursor {
  /** @internal */
  constructor(
    private readonly masking: Masking,
    private readonly states: ReadonlyMap<FieldPath, readonly number[]>,
    private readonly work: { count: number },
    private readonly parent?: FieldCursor,
    private readonly key?: string
  ) {}

  /** The keys from the root to this point, written out only when asked (for a field a scope revealed). */
  get path(): string[] {
    const keys = this.parent === undefined || this.key === undefined ? [] : this.parent.path;
    if (this.key !== undefined) {
      keys.push(this.key);
    }
    return keys;
  }

  /** The cursor one key deeper. */
  child(key: string): FieldCursor {
    const next = new Map<FieldPath, readonly number[]>();
    for (const [glob, places] of this.states) {
      next.set(glob, places.length === 0 ? places : advance(glob.segments, places, key, this.work));
    }
    return new FieldCursor(this.masking, next, this.work, this, key);
  }

  /** What the field at this point is, to the scopes that apply. */
  get decision(): MaskDecision {
    return this.masking.decideFields((glob) => this.states.get(glob)?.includes(glob.segments.length) === true);
  }
}

/** Where the name of a serialised parameter stops being the name: at its first `[` or `.`. */
const firstSeparator = (name: string): number => {
  for (let at = 0; at < name.length; at += 1) {
    if (name[at] === "[" || name[at] === ".") {
      return at;
    }
  }
  return name.length;
};

/** The scopes that apply to one request, and what each name is to them. */
export class Masking {
  /** Every field glob of every scope, once. */
  private readonly globs: readonly FieldPath[];
  private readonly work = { count: 0 };

  constructor(private readonly layers: readonly MaskLayer[]) {
    this.globs = layers.flatMap((layer) => [...(layer.mask?.fields ?? []), ...(layer.reveal?.fields ?? [])]);
  }

  /**
   * How many places of a glob a walk has looked at so far, across every cursor of this masking: what a test counts to show
   * that the work grows with the body and not with its square. Internal.
   * @internal
   */
  get fieldWork(): number {
    return this.work.count;
  }

  /** The cursor at the root of a body: nothing consumed. */
  fieldRoot(): FieldCursor {
    return new FieldCursor(this, new Map(this.globs.map((glob) => [glob, withSkips(glob.segments, [0])])), this.work);
  }

  /** @internal */
  decideFields(at: (glob: FieldPath) => boolean): MaskDecision {
    return this.decide((names) => names.fields.some(at));
  }

  /** What a header is, by its name. */
  header(name: string): MaskDecision {
    const lower = name.toLowerCase();
    return this.decide((names) => names.headers.includes(lower));
  }

  /**
   * What a query parameter is, by its name. The client writes an array or an object under a name of its own (`token[]`,
   * `token[0]`, `token[k]`, `token.k`), so a name that is masked is matched by the part before the first `[` or `.` as well.
   */
  query(name: string): MaskDecision {
    const lower = name.toLowerCase();
    const base = lower.slice(0, firstSeparator(lower));
    return this.decide((names) => names.query.includes(lower) || (base !== lower && names.query.includes(base)));
  }

  /** What a JSON field is, by its path from the root (an array adds no segment). */
  field(path: readonly string[]): MaskDecision {
    return path.reduce((cursor, key) => cursor.child(key), this.fieldRoot()).decision;
  }

  /** Whether any scope names a JSON field, so a body needs reading at all. */
  get hasFields(): boolean {
    return this.layers.some((layer) => (layer.mask?.fields.length ?? 0) > 0 || (layer.reveal?.fields.length ?? 0) > 0);
  }

  /**
   * Whether a field glob could mask a member called `key` somewhere: for a key whose place in a body cannot be told. A
   * glob covers the key its last segment names, and one that ends in `*` or `**` could cover any key.
   */
  mayName(key: string): boolean {
    return this.layers.some((layer) =>
      layer.mask?.fields.some(({ segments }) => {
        const last = segments[segments.length - 1];
        return last === "*" || last === "**" || last === key;
      })
    );
  }

  /**
   * Whether a field mask could hide what stands under `keys`, wherever in a body the first of them is: for a value a check
   * expected, which was written at no known place. A field mask that a later scope reveals, written the same way, hides
   * nothing.
   */
  couldHide(keys: readonly string[]): boolean {
    const live = new Map<string, FieldPath>();
    for (const { mask, reveal } of this.layers) {
      reveal?.fields.forEach(({ source }) => live.delete(source));
      mask?.fields.forEach((glob) => live.set(glob.source, glob));
    }
    return [...live.values()].some(({ segments }) => {
      // Any segment may be the one the first key is matched against.
      let places = withSkips(segments, segments.map((_, at) => at));
      return keys.some((key) => (places = advance(segments, places, key, { count: 0 })).includes(segments.length));
    });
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

/**
 * One `?name=value` or `&name=value`. A value runs to the next `&`, to a `#`, or to whitespace (a URL in a sentence); a quote or an
 * apostrophe is part of it, since a credential can hold one and showing the rest of it would leak it.
 */
const QUERY_PAIR = /([?&])([^=&#\s"'<>?;]+)=([^&#\s]*)/g;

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

/**
 * The value of each query parameter in `text` that the masks name: as written, and as it reads decoded, with a `+` both as
 * a space and as itself. These are what an error's cause could repeat outside a URL.
 */
export function maskedQueryValues(text: string, masking: Masking): string[] {
  return [...text.matchAll(QUERY_PAIR)].flatMap(([, , rawName = "", value = ""]) =>
    masking.query(decoded(rawName)) === "masked" ? [value, decoded(value), decoded(value.replace(/\+/g, "%2B"))] : []
  );
}

/**
 * The value of a header that carries a URL with its masked query parameters replaced. A `Link` header holds its URLs between `<`
 * and `>`, so each is taken out first and the parameters after it (`rel="next"`) are left alone; any other such header
 * (`Location`, `Content-Location`, `Refresh`) is read as text. Found by scanning, so the time is linear in the value.
 */
export function maskUrlHeader(name: string, value: string, masking: Masking, hits?: Set<string>): string {
  if (name.trim().toLowerCase() !== "link") {
    return maskQueryText(value, masking, hits);
  }
  let out = "";
  let from = 0;
  for (;;) {
    const open = value.indexOf("<", from);
    const close = open === -1 ? -1 : value.indexOf(">", open + 1);
    if (close === -1) {
      return out + maskQueryText(value.slice(from), masking, hits);
    }
    out += value.slice(from, open + 1) + maskQueryText(value.slice(open + 1, close), masking, hits);
    from = close;
  }
}

const MAX_DEPTH = 500;

/** What a recorded copy shows where a body is nested beyond the walk's limit. */
export const OMITTED = `‹omitted: nested beyond ${MAX_DEPTH} levels›`;

const walkJson = (
  value: unknown,
  at: FieldCursor,
  masking: Masking,
  hits: Set<string> | undefined,
  ancestors: WeakSet<object>,
  depth: number
): unknown => {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  // A reference back to an object being walked is not kept: it would lead from the masked copy to the unmasked original.
  if (ancestors.has(value)) {
    return "[Circular]";
  }
  // Past the limit the walk stops, and what it did not see may hold a masked field: the recorded copy leaves it out.
  if (depth > MAX_DEPTH) {
    return OMITTED;
  }
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const masked = value.map((inner) => walkJson(inner, at, masking, hits, ancestors, depth + 1));
      return masked.some((inner, at) => inner !== value[at]) ? masked : value;
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, inner] of Object.entries(value)) {
      const here = at.child(key);
      const decision = here.decision;
      let next: unknown;
      if (decision === "masked") {
        next = MASK;
      } else {
        // The path is only written out for a field a scope revealed, so a walk does not copy it at every node.
        if (decision === "revealed") {
          hits?.add(here.path.join("."));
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
  return masking.hasFields ? walkJson(value, masking.fieldRoot(), masking, hits, new WeakSet(), 0) : value;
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
    const masked = walkJson(parsed, masking.fieldRoot(), masking, hits, new WeakSet(), 0);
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

/** The response headers that hold a URL, so a signed one is masked (and a revealed name marked) in them too. */
export const URL_HEADER_NAMES: ReadonlySet<string> = new Set(["location", "content-location", "link", "refresh"]);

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
  for (const [name, value] of Object.entries(response?.headers ?? {})) {
    if (URL_HEADER_NAMES.has(name.toLowerCase()) && typeof value === "string") {
      maskUrlHeader(name, value, masking, query);
    }
  }
  for (const name of Object.keys(request.params ?? {})) {
    if (masking.query(name) === "revealed") {
      query.add(name);
    }
  }
  const fields = new Set<string>();
  for (const body of [request.data, request.message?.payload, response?.data]) {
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
 * @example
 * ```ts
 * import { maskQueryInText } from "@autometa/http";
 *
 * console.log(maskQueryInText("https://cafe.test/menu?sig=abc123")); // the sig value is masked
 * ```
 */
export function maskQueryInText(text: string, request?: HTTPRequest<unknown>): string {
  return maskQueryText(text, maskingFor(request));
}

/**
 * Text with the `user:pass@` of every URL in it cut out, so the rest is as it was. A cause's own message can carry the URL
 * (fetch's "includes credentials: http://user:pass@host/..."), and the userinfo is never shown.
 */
export function withoutUserinfo(text: string): string {
  let out = "";
  let copied = 0;
  let at = text.indexOf("://");
  while (at !== -1) {
    const authority = at + 3;
    if (!hasSchemeBefore(text, at)) {
      at = text.indexOf("://", authority);
      continue;
    }
    // The authority runs to the first `/`, `?`, `#` or whitespace (or the end). Its last `@` ends the userinfo.
    let end = authority;
    let lastAt = -1;
    while (end < text.length && !isAuthorityEnd(text.charCodeAt(end))) {
      if (text.charCodeAt(end) === AT) lastAt = end;
      end++;
    }
    if (lastAt !== -1) {
      out += text.slice(copied, authority);
      copied = lastAt + 1;
    }
    // The authority holds no `/`, so no `://` starts inside it: the search resumes at its end.
    at = text.indexOf("://", end);
  }
  return out + text.slice(copied);
}

const SLASH = 47;
const AT = 64;
/** The longest scheme looked for before a `://`: a bound, so the scan back is constant per match. */
const MAX_SCHEME = 32;

function isAuthorityEnd(code: number): boolean {
  return code === SLASH || code === 63 /* ? */ || code === 35 /* # */ || code <= 32;
}

/** Whether the characters before `at` are a scheme (a letter, then letters, digits, `+`, `.` or `-`). */
function hasSchemeBefore(text: string, at: number): boolean {
  let start = at;
  while (start > 0 && at - start < MAX_SCHEME && isSchemeChar(text.charCodeAt(start - 1))) start--;
  return start < at && isLetter(text.charCodeAt(start));
}

function isLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isSchemeChar(code: number): boolean {
  return isLetter(code) || (code >= 48 && code <= 57) || code === 43 || code === 46 || code === 45;
}
