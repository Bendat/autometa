import { ensure, type StandardSchemaLike } from "@autometa/assertions";
import { recordCheck, unrecorded, withoutValues } from "@autometa/assertions/internal";
import { plainValue } from "@autometa/gherkin";
import { defineStepPack, docStringOf, readPack, response, tableOf, type AnyNode, type PackMeta, type ParameterType, type ParamMap, type Requires, type StateHandle, type StepInfo, type StepOptions, type StepPack, type StepWorld } from "@autometa/suite-tree";
import {
  getStepContext,
  registerPackAttachHook,
  withStepSource,
  type InternalStepContext,
  type PackAttachContext,
  type SourceRef,
} from "@autometa/suite-tree/internal";
import type { Envelope, Message } from "../envelopes/types";
import { HTTP } from "../http";
import type { HTTPResponse } from "../http-response";
import { runSchemaParser } from "../schema.map";
import { checkSpecName, resolveNamedSpec } from "../named-spec";
import type { HttpSpec, HttpSpecOperation } from "../spec";
import type { HTTPMethod, SchemaParser, StatusCode } from "../types";
import { didYouMean, httpStepsError } from "./errors";
import { getExchange, recordExchange, type StoredExchange } from "./exchange-store";
import { assertComparable, assertPayloadComparable } from "./body-check";
import {
  captureMappingSite,
  collectVisibleMatchers,
  formatEnsureFailureDetail,
  maskingOfExchange,
  readableBy,
  reportCheckFailure,
  shownSubject,
  shownUnreadable,
} from "./format-failure";
import { maskedCheckFailure, maskedComparison, maskedHeaderComparison } from "./masked-comparison";
import { isBytes, refuseBadFunctions, type PlaceholderFunctions } from "./functions";
import { compileExpectedTemplate, validateStaticMarkers, type MarkerRuntimeContext } from "./markers";
import { EXAMPLE_ENVELOPE, messageAttributes, payloadAsResponse, readMessage, refuseBadEnvelope } from "./messages";
import { readPayloadFile } from "./payload-files";
import {
  defaultSucceedsFromOperation,
  discoverCandidateClients,
  extractRouteVars,
  parseRequestTarget,
  resolveClientSpecs,
  resolveOperationRoute,
  substituteRouteVars,
  validateStaticOperation,
  type NamedClient,
} from "./routing";
import {
  describeStatus,
  formatStatus,
  matchesStatus,
  parseStatusInput,
  type ParsedStatus,
  type StatusClass,
  type StatusInput,
} from "./status";
import { recordBody, recordHeader } from "./check-record";
import { entrySites } from "./entry-sites";
import { recordStatus } from "./status-record";
import {
  applyTableToBody,
  docStringOnWorld,
  extractRawTable,
  parseStepTable,
  readCheckDocString,
  readDocStringPayload,
  type TableConfig,
} from "./tables";
import {
  referencesTablePlaceholder,
  finishRequestValue,
  readWrittenMarkers,
  resolveTemplate,
  uniqueOf,
  validateTemplatePlaceholders,
  type StoredResponseRef,
  type TemplateRuntimeContext,
} from "./templates";
import { UNIQUE_FUNCTIONS } from "./functions";
import {
  CALL_ACTION_HINTS,
  CALL_ACTION_KEYS,
  CHECK_KEYS,
  CHECK_MESSAGE_KEYS,
  ANCHORED_CONFIG_KEYS,
  CONFIG_KEYS,
  DEFINED_WITH_KEYS,
  REQUEST_ACTION_KEYS,
  TABLE_KEYS,
  refuseUnknownKeys,
} from "./unknown-keys";

const PACK_SYMBOL = Symbol.for("@autometa/suite-tree/pack");
const WRAPS_SYMBOL = Symbol.for("@autometa/suite-tree/wraps");

export type EmptyRecord = Record<never, never>;

/** A spec a pack is given: the object, or its name in the config's `openapi.specs` (D-175), loaded when the pack first needs it. */
export type HttpSpecRef = HttpSpec | string;

/** Response slots of a pack: a key, mapped to the business phrase steps use for that response. */
export type ResponseMap = Record<string, string>;

export type OperationIdOf<S extends HttpSpec> =
  S["operations"] extends readonly { readonly id: infer Id extends string }[]
    ? string extends Id
      ? string
      : Id
    : string;

export type OperationIdsFromConfig<SpecSingle, SpecList> =
  SpecSingle extends HttpSpec
    ? OperationIdOf<SpecSingle>
    : SpecList extends readonly (infer Item extends HttpSpec)[]
      ? OperationIdOf<Item>
      : string;

/** A request written as `"METHOD /path"`, with `{name}` placeholders in the path. */
export type RequestTarget = `${HTTPMethod} /${string}` | (string & EmptyRecord);

/**
 * What a mapping's own functions are given: the step's world plus its arguments, table, doc string and the stored
 * responses.
 */
export interface EscapeWorldContext<W = Record<string, unknown>> {
  /** The step's arguments by name. */
  readonly args: Readonly<Record<string, unknown>>;
  /** The step's table read as values, or `undefined`. */
  readonly table: unknown;
  /** The step's table as rows of text, or `undefined`. */
  readonly rawTable: readonly (readonly string[])[] | undefined;
  /** The step's doc string as read, or `undefined`. */
  readonly docString: unknown;
  /** The world's `app` fixtures. */
  readonly app: W extends { readonly app: infer App } ? App : Record<string, unknown>;
  /** The world's env. */
  readonly env: W extends { readonly env: infer Env } ? Env : Record<string, unknown>;
  /** The world's `http` client. */
  readonly http: W extends { readonly http: infer H } ? H : HTTP;
  /** The node's `ensure`. */
  readonly ensure: W extends { readonly ensure: infer E } ? E : typeof ensure;
  /** The node's `is` matchers. */
  readonly is: W extends { readonly is: infer I } ? I : Record<string, (...args: unknown[]) => unknown>;
  /** The stored responses by slot key. */
  readonly responses: Readonly<Record<string, HTTPResponse<unknown>>>;
}

/**
 * A request body written as data: JSON-ish, with `#(...)` placeholders allowed in its strings. It is deliberately not
 * `unknown`: `unknown | ((ctx) => ...)` collapses to `unknown`, and then an inline body function gets no contextual type.
 */
export type BodyTemplate = string | number | boolean | null | readonly unknown[] | { readonly [key: string]: unknown };

/** The step keywords an action is registered for: `Given`, `When` or both. */
export type ActionKeyword = "Given" | "When" | readonly ("Given" | "When")[];

/** A mapped step that makes a request (by `request`, `operation` or `call`, exactly one) and stores the response. */
export interface ActionDef<
  RKeys extends string = string,
  W = Record<string, unknown>,
  OpId extends string = string,
> {
  /**
   * Names for the step expression's parameters, in order.
   *
   * Default: the parameter names in the expression, `arg0`, `arg1` for unnamed ones.
   */
  readonly args?: readonly string[];
  /**
   * The step keywords to register.
   *
   * @defaultValue "When"
   */
  readonly keyword?: ActionKeyword;
  /** The request to make, such as `"POST /orders"`. */
  readonly request?: RequestTarget;
  /** The OpenAPI `operationId` to call, found in the pack's specs or a client's. */
  readonly operation?: OpId | (string & EmptyRecord);
  /** Code that makes the request itself and returns the response; request keys do not go with it. */
  readonly call?: (ctx: EscapeWorldContext<W>) => HTTPResponse<unknown> | Promise<HTTPResponse<unknown>>;
  /**
   * Values for the route's `{name}` placeholders, over the step's arguments.
   *
   * Default: the arguments only.
   */
  readonly path?: Readonly<Record<string, unknown>> | ((ctx: EscapeWorldContext<W>) => Readonly<Record<string, unknown>>);
  /**
   * Query parameters.
   *
   * Default: none.
   */
  readonly query?: Readonly<Record<string, unknown>> | ((ctx: EscapeWorldContext<W>) => Readonly<Record<string, unknown>>);
  /**
   * Headers to set.
   *
   * Default: none.
   */
  readonly headers?: Readonly<Record<string, unknown>> | ((ctx: EscapeWorldContext<W>) => Readonly<Record<string, unknown>>);
  /** Headers the client sends that this request leaves out. */
  readonly withoutHeaders?: readonly string[];
  /**
   * The request body, a template or a function; a step table is merged into it.
   *
   * Default: none, or the table for a method other than `GET` and `HEAD`.
   */
  readonly body?: BodyTemplate | ((ctx: EscapeWorldContext<W>) => unknown);
  /**
   * The payload of a message, sent wrapped in the envelope (D-169): a template or a function, as `body`. An action has a
   * `body` (sent as it is) or a `message`, not both, and a step table fills the message as it fills a body.
   */
  readonly message?: BodyTemplate | ((ctx: EscapeWorldContext<W>) => unknown);
  /** The message's attributes (Pub/Sub attributes, CloudEvents extensions). Every value is sent as text. */
  readonly attributes?: Readonly<Record<string, unknown>> | ((ctx: EscapeWorldContext<W>) => Readonly<Record<string, unknown>>);
  /** The envelope this action's `message` is wrapped in, instead of the config's. */
  readonly envelope?: Envelope;
  /** How the step's table is read and where it goes. */
  readonly table?: TableConfig;
  /**
   * Schemas that validate the response, by status or status class.
   *
   * Default: no validation.
   */
  readonly returns?: Readonly<Partial<Record<number | StatusClass, SchemaParser>>>;
  /**
   * The statuses that count as success.
   *
   * Default: the operation's documented 2xx statuses, else `"2xx"`.
   */
  readonly succeeds?: StatusInput;
  /**
   * The statuses that count as a refusal.
   *
   * @defaultValue "4xx"
   */
  readonly fails?: StatusInput;
  /**
   * Whether the step fails when the answer is outside `succeeds`. It is `true` for an action reached through `Given` (an
   * `And` or `But` after a `Given` too) and `false` otherwise. Say `false` for setup that is meant to be refused.
   */
  readonly mustSucceed?: boolean;
  /**
   * The response slot the response is stored in, for a check or an outcome step to read.
   *
   * Default: the response is not stored.
   */
  readonly storeAs?: RKeys;
}

/**
 * A mapped `Then` step that asserts on a stored response; at least one of `status`, `matches`, `contains`, `header` or
 * `check`.
 */
export interface CheckDef<RKeys extends string = string, W = Record<string, unknown>> {
  /**
   * Names for the step expression's parameters.
   *
   * Default: the names in the expression.
   */
  readonly args?: readonly string[];
  /** The response slot to read. */
  readonly response: RKeys;
  /**
   * The status expected.
   *
   * Default: not checked.
   */
  readonly status?: StatusInput;
  /**
   * Reads the response as a message of the config's envelope (D-170), so that `matches`, `contains` and `table` apply to
   * its payload: `true` for the whole response, `{ at: "receivedMessages[0]" }` for a value in its body.
   */
  readonly message?: true | { readonly at: string };
  /** The expected body, compared for equality, with `#...` markers allowed. */
  readonly matches?: unknown;
  /** A part the body must contain, with `#...` markers allowed. */
  readonly contains?: unknown;
  /** Expected response header values by name. */
  readonly header?: Readonly<Record<string, unknown>>;
  /** How the step's table is read. */
  readonly table?: TableConfig;
  /** Your own assertion on the response; a throw fails the step. */
  readonly check?: (response: HTTPResponse<unknown>, ctx: CheckContext<W>) => unknown;
}

/** What a check's own function is handed. */
export interface CheckContext<W = Record<string, unknown>> extends EscapeWorldContext<W> {
  /** The message the response carries, unwrapped, when the check says `message`. */
  readonly message?: Message;
}

export type UnionToIntersection<U> =
  (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;

/** The world a pack needs for one client fixture: `http` at the top, any other under `app`, unless `space` says. */
export type ClientNeed<K extends string, Space extends "app" | "top" | undefined = undefined> =
  Space extends "top"
    ? { readonly [P in K]: HTTP }
    : Space extends "app"
      ? { readonly app: { readonly [P in K]: HTTP } }
      : K extends "http"
        ? { readonly http: HTTP }
        : { readonly app: { readonly [P in K]: HTTP } };

/** The world a pack needs for a list of client fixtures. */
export type ClientsNeed<C extends readonly string[]> =
  C["length"] extends 0
    ? EmptyRecord
    : UnionToIntersection<{ [I in keyof C]: C[I] extends string ? ClientNeed<C[I]> : never }[number]>;

export type ResponseStateHandles<R extends ResponseMap> = {
  readonly [K in keyof R]: StateHandle<HTTPResponse<unknown>>;
};

/**
 * The client an anchored pack sends through: a client fixture's name, a client, or a function that reads one from the
 * step's world.
 */
export type HttpClientChoice<W = Record<string, unknown>> = string | HTTP | ((world: W) => HTTP | Promise<HTTP>);

/** The world a retargeted pack needs: the client, and for an anchored pack the anchor's world too. */
type Retargeted<Anchor, Need> = [Anchor] extends [never] ? Need : Anchor & Need;

/** What `with(...)` of a pack from {@link defineHttpSteps} takes to retarget it. */
export interface HttpStepsWithOptions<K extends string = string, C extends readonly string[] = readonly string[]> {
  /**
   * The client fixture the actions send through.
   *
   * Default: the config's `clients`, else the fixture `http` for a `request` action, or the client whose spec has the
   * operation.
   */
  readonly http?: K;
  /**
   * Where `http` is looked up; ignored without `http`.
   *
   * Default: the fixture of that name, wherever it is.
   */
  readonly space?: "app" | "top";
  /**
   * Client fixtures to search for an operation; the first serves `request` actions.
   *
   * Default: the config's `clients`.
   */
  readonly clients?: C;
  /**
   * Specs added to the config's, to look up operations in.
   *
   * Default: none added.
   */
  readonly specs?: readonly HttpSpecRef[];
  /**
   * The copy's pack name.
   *
   * Default: the pack's name followed by `:` and the client or clients, or `:derived`.
   */
  readonly name?: string;
}

/** A step pack from {@link defineHttpSteps}, with `with(...)` to retarget it. */
export interface HttpStepsPack<
  N extends string = string,
  W = unknown,
  PM = unknown,
  R extends ResponseMap = ResponseMap,
  Anchor = never,
> extends StepPack<N, W, PM, ResponseStateHandles<R>> {
  /**
   * A copy of the pack as first defined, aimed at other clients; this pack is unchanged and earlier `with` choices are
   * not kept.
   */
  with<K extends string, Sp extends "app" | "top" | undefined = undefined>(options: {
    readonly http: K;
    readonly space?: Sp;
    readonly name?: string;
  }): HttpStepsPack<string, Retargeted<Anchor, ClientNeed<K, Sp>>, PM, R, Anchor>;
  with<ClientKey extends string>(options: {
    readonly clients: readonly ClientKey[];
    readonly specs?: readonly HttpSpecRef[];
    readonly name?: string;
  }): HttpStepsPack<string, Retargeted<Anchor, ClientsNeed<readonly ClientKey[]>>, PM, R, Anchor>;
  /** An anchored pack only: a client, or a function that reads one from the anchor's world. */
  with(options: {
    readonly http: [Anchor] extends [never] ? never : HTTP | ((world: Anchor) => HTTP | Promise<HTTP>);
    readonly name?: string;
  }): HttpStepsPack<string, Anchor, PM, R, Anchor>;
}

/** What {@link defineHttpSteps} takes: the response slots, the mapped steps and what they use. */
export interface DefineHttpStepsConfig<
  R extends ResponseMap,
  W = Record<string, unknown>,
  PT extends readonly ParameterType[] = readonly [],
  Sp extends HttpSpecRef | undefined = undefined,
  Sps extends readonly HttpSpecRef[] | undefined = undefined,
  C extends readonly string[] | undefined = undefined,
> {
  /** The response slots and their business phrases; at least one. */
  readonly responses: R;
  /**
   * Table column or row names mapped to body paths.
   *
   * Default: a name is camel-cased (`Order id` is `orderId`).
   */
  readonly fields?: Readonly<Record<string, string>>;
  /**
   * Standard Schemas that `#schema Name` markers refer to.
   *
   * Default: none.
   */
  readonly schemas?: Readonly<Record<string, StandardSchemaLike>>;
  /**
   * An OpenAPI spec, or its config name, that `operation` actions are looked up in.
   *
   * Default: none.
   */
  readonly spec?: Sp;
  /**
   * Several specs, as `spec`.
   *
   * Default: none.
   */
  readonly specs?: Sps;
  /**
   * Client fixtures the actions send through; the first serves `request` actions.
   *
   * Default: the fixture `http`, or for `operation`, any client with a spec.
   */
  readonly clients?: C;
  /**
   * Parameter types the steps use.
   *
   * Default: those of the node the pack is attached to.
   */
  readonly parameterTypes?: PT;
  /**
   * Steps that make requests, keyed by step expression.
   *
   * Default: none.
   */
  readonly actions?: Readonly<Record<string, ActionDef<keyof R & string, W, OperationIdsFromConfig<Sp, Sps>>>>;
  /**
   * `Then` steps that assert on responses, keyed by step expression.
   *
   * Default: none.
   */
  readonly checks?: Readonly<Record<string, CheckDef<keyof R & string, W>>>;
  /**
   * Functions a placeholder may call besides the built-ins (D-165): `#(cents(price))`. Synchronous and pure; a name that is a
   * built-in is AM4501.
   *
   * Default: only the built-ins.
   */
  readonly functions?: PlaceholderFunctions;
  /**
   * The envelope the actions' `message` is wrapped in and a check's `message` is unwrapped with (D-169). An action may
   * name its own.
   *
   * Default: none, so an action or check with a `message` needs one of its own or fails with `AM4501`.
   */
  readonly envelope?: Envelope;
}

/** What {@link defineHttpSteps} takes after a suite-tree node: the config, and `http` to choose its client. */
export type DefineAnchoredHttpStepsConfig<
  R extends ResponseMap,
  W = Record<string, unknown>,
  PT extends readonly ParameterType[] = readonly [],
  Sp extends HttpSpecRef | undefined = undefined,
  Sps extends readonly HttpSpecRef[] | undefined = undefined,
  C extends readonly string[] | undefined = undefined,
> = DefineHttpStepsConfig<R, W, PT, Sp, Sps, C> & {
  /**
   * The client the actions send through, such as `(world) => world.app.adminApi.client`. Not with `clients`.
   *
   * Default: as `clients` says.
   */
  readonly http?: HttpClientChoice<W>;
};

/** The world an anchored pack needs: the anchor's, with the clients the config names. */
export type AnchoredWorldNeed<W, C extends readonly string[] | undefined> = [C] extends [undefined]
  ? W
  : W & ClientsNeed<Exclude<C, undefined>>;

export type UnanchoredParamMap<PT extends readonly ParameterType[] | undefined> =
  Requires["parameterTypes"] extends infer _Ignore
    ? PT extends readonly ParameterType[]
      ? ParamMap<{
          readonly env: EmptyRecord;
          readonly state: EmptyRecord;
          readonly app: EmptyRecord;
          readonly top: EmptyRecord;
          readonly params: { [E in PT[number] as E["name"]]: E extends { readonly "~out": infer O } ? O : unknown };
          readonly tables: EmptyRecord;
          readonly docs: EmptyRecord;
          readonly matchers: EmptyRecord;
          readonly facets: EmptyRecord;
          readonly own: never;
        }>
      : ParamMap<{
          readonly env: EmptyRecord;
          readonly state: EmptyRecord;
          readonly app: EmptyRecord;
          readonly top: EmptyRecord;
          readonly params: EmptyRecord;
          readonly tables: EmptyRecord;
          readonly docs: EmptyRecord;
          readonly matchers: EmptyRecord;
          readonly facets: EmptyRecord;
          readonly own: never;
        }>
    : never;

export type UnanchoredWorldNeed<
  C extends readonly string[] | undefined,
  Sp extends HttpSpecRef | undefined,
  Sps extends readonly HttpSpecRef[] | undefined,
> = [C] extends [undefined]
  ? [Sp] extends [undefined]
    ? [Sps] extends [undefined]
      ? { readonly http: HTTP }
      : EmptyRecord
    : EmptyRecord
  : ClientsNeed<Exclude<C, undefined>>;

function inferExpressionParamNames(expression: string): string[] {
  const names: string[] = [];
  for (let i = 0; i < expression.length; i++) {
    const ch = expression[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "{") {
      const end = expression.indexOf("}", i + 1);
      if (end !== -1) {
        names.push(expression.slice(i + 1, end).trim());
        i = end;
      }
    }
  }
  return names;
}

function resolveArgNames(expression: string, explicitArgs?: readonly string[], location?: string): string[] {
  const exprParams = inferExpressionParamNames(expression);
  const names = explicitArgs !== undefined ? [...explicitArgs] : exprParams.map((param, idx) => (param === "" ? `arg${idx}` : param));
  for (const name of names) {
    refuseUniqueName(`'${expression}': argument "${name}"`, name, location);
  }
  return names;
}

/**
 * `#(unique)` and `#(uniqueInt)` are the scenario's unique values, so a response slot or an argument of the same name would
 * be shadowed by them and never read: it is refused where it is written.
 */
function refuseUniqueName(what: string, name: string, location?: string): void {
  if (UNIQUE_FUNCTIONS.includes(name)) {
    throw httpStepsError(
      "AM4501",
      `${what} is named "${name}", which is a built-in placeholder (#(${name})): the placeholder would hide it. Pick another name.`,
      location ? { location } : undefined
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function refuseBadClientChoice(choice: unknown, anchorNode: AnyNode | undefined, label: string, location: string | undefined): void {
  const locOpt = location ? { location } : undefined;
  if (anchorNode === undefined) {
    throw httpStepsError(
      "AM4501",
      `${label}: only an anchored pack, defineHttpSteps(node, name, config), takes "http" this way. Name the client fixture with "clients", or .with({ http: "<fixture>" }).`,
      locOpt
    );
  }
  if (!(choice instanceof HTTP) && typeof choice !== "function" && !(typeof choice === "string" && choice.trim() !== "")) {
    throw httpStepsError("AM4501", `${label}: "http" must be a client fixture's name, a client, or (world) => client.`, locOpt);
  }
}

/** The client a pack was given, or the one its selector reads from the step's world. */
async function givenClient(
  choice: Exclude<HttpClientChoice, string>,
  world: Record<string, unknown>,
  stepLabel: string,
  location: string | undefined
): Promise<readonly NamedClient[]> {
  const client: unknown = typeof choice === "function" ? await choice(world) : choice;
  if (!(client instanceof HTTP)) {
    throw httpStepsError(
      "AM4501",
      `'${stepLabel}': the "http" selector must give an HTTP client, got ${client === undefined ? "undefined" : typeof client}.`,
      location ? { location } : undefined
    );
  }
  return [{ name: "http", client: client as unknown as HTTP }];
}

function compileActionSchemas(
  returns: Readonly<Partial<Record<number | StatusClass, SchemaParser>>> | undefined,
  stepLabel: string,
  location?: string
): ReadonlyArray<{ readonly kind: "exact"; readonly code: number; readonly parser: SchemaParser } | { readonly kind: "range"; readonly from: number; readonly to: number; readonly parser: SchemaParser }> {
  if (!returns) {
    return [];
  }
  type CompiledSchema =
    | { readonly kind: "exact"; readonly code: number; readonly parser: SchemaParser }
    | { readonly kind: "range"; readonly from: number; readonly to: number; readonly parser: SchemaParser };
  const ranges: CompiledSchema[] = [];
  const exacts: CompiledSchema[] = [];
  const locOpt = location ? { location } : undefined;
  for (const [rawKey, parser] of Object.entries(returns)) {
    if (parser === undefined) continue;
    const classMatch = /^([1-5])xx$/i.exec(rawKey.trim());
    if (classMatch) {
      const prefix = Number(classMatch[1]);
      const from = prefix * 100;
      const to = from + 99;
      // D-29 item 2: status-class schemas (such as '4xx' / '5xx') skip validation when the response body is empty.
      const emptySafeParser: SchemaParser = (data: unknown) => {
        if (data === undefined || data === null || data === "") {
          return data;
        }
        return runSchemaParser(parser, data, `status ${prefix}xx`);
      };
      ranges.push({ kind: "range", from, to, parser: emptySafeParser });
      continue;
    }
    if (/^\d{3}$/.test(rawKey.trim())) {
      const code = Number.parseInt(rawKey.trim(), 10);
      if (code >= 100 && code <= 599) {
        exacts.push({ kind: "exact", code, parser });
        continue;
      }
    }
    throw httpStepsError(
      "AM4506",
      `'${stepLabel}': invalid returns status key "${rawKey}". Expected a 3-digit status code (201) or status class ("4xx").`,
      locOpt
    );
  }
  // Register status-class defaults first so exact numeric status overrides win regardless of declaration key order.
  return [...ranges, ...exacts];
}

/** A mapped action's doc string is JSON only when tagged json. */
function parseRequestDocString(
  info: { readonly content: string; readonly mediaType?: string } | undefined,
  stepLabel: string,
  location?: string
): unknown {
  if (info === undefined) {
    return undefined;
  }
  const payload = readDocStringPayload(info, stepLabel, "tagged", location);
  // A JSON doc string is written, like a mapping's body: its markers are read once, here. A text doc string is the text.
  return payload.readAs === "json" ? readWrittenMarkers(payload.value) : payload.value;
}

/** A mapped check's doc string is read as the response it checks needs (D-163): see `readCheckDocString`. */
function parseCheckDocString(
  info: { readonly content: string; readonly mediaType?: string } | undefined,
  stepLabel: string,
  response: HTTPResponse<unknown>,
  location?: string
): unknown {
  return info === undefined ? undefined : readCheckDocString(info, stepLabel, response, location).value;
}

function buildEscapeContext(
  world: Record<string, unknown>,
  extras: {
    readonly args: Readonly<Record<string, unknown>>;
    readonly table: unknown;
    readonly rawTable: readonly (readonly string[])[] | undefined;
    readonly docString: unknown;
    readonly responses: Readonly<Record<string, HTTPResponse<unknown>>>;
    readonly message?: Message;
  }
): CheckContext {
  const ctx = Object.create(world) as Record<string, unknown>;
  Object.defineProperties(ctx, {
    args: { value: Object.freeze({ ...extras.args }), enumerable: true },
    table: { value: extras.table, enumerable: true },
    rawTable: { value: extras.rawTable, enumerable: true },
    docString: { value: extras.docString, enumerable: true },
    responses: { value: extras.responses, enumerable: true },
    ...(extras.message !== undefined ? { message: { value: extras.message, enumerable: true } } : {}),
  });
  return ctx as unknown as CheckContext;
}

function collectWrappingFns(candidates: readonly unknown[]): ((...args: never[]) => unknown)[] {
  return candidates.filter((entry): entry is (...args: never[]) => unknown => typeof entry === "function");
}

type AnyHttpStepsConfig = DefineAnchoredHttpStepsConfig<
  ResponseMap,
  Record<string, unknown>,
  readonly ParameterType[],
  HttpSpecRef | undefined,
  readonly HttpSpecRef[] | undefined,
  readonly string[] | undefined
>;

type AnyHttpStepsPack = HttpStepsPack<string, unknown, unknown, ResponseMap>;

/**
 * The operation a pack's specs describe, once the ones it was given by name are loaded: what `validateStaticOperation` does
 * for spec objects while the file loads, done at the first run for names (an unknown id is `AM4320`, a shared one `AM4321`).
 */
async function namedOperation(
  names: readonly string[],
  objects: readonly HttpSpec[],
  operationId: string,
  stepLabel: string,
  location: string | undefined
): Promise<{ readonly method: HTTPMethod; readonly path: string; readonly operation: HttpSpecOperation }> {
  const loaded = await Promise.all(names.map((name) => resolveNamedSpec(name)));
  const operation = validateStaticOperation(operationId, [...objects, ...loaded], stepLabel, location);
  return { method: operation.method.toUpperCase() as HTTPMethod, path: operation.path, operation };
}

function buildHttpStepsPack(
  anchorNode: AnyNode | undefined,
  name: string,
  config: AnyHttpStepsConfig,
  callSite: string | undefined,
  source: SourceRef | undefined,
  clientOverride?: { readonly http?: HttpClientChoice; readonly space?: "app" | "top"; readonly clients?: readonly string[]; readonly specs?: readonly HttpSpecRef[] }
): AnyHttpStepsPack {
  if (typeof name !== "string" || name.trim() === "" || name.trim() !== name) {
    throw httpStepsError("AM4501", `defineHttpSteps("${String(name)}") requires a non-empty pack name without leading/trailing whitespace.`, callSite ? { location: callSite } : undefined);
  }
  if (isRecord(config)) {
    refuseUnknownKeys(config, {
      label: `defineHttpSteps("${name}")`,
      where: "the config",
      takes: "The config takes",
      // `http` is listed where it can be written, and read where it cannot, to be refused in its own words.
      known: anchorNode !== undefined || "http" in config ? ANCHORED_CONFIG_KEYS : CONFIG_KEYS,
      ...(callSite ? { location: callSite } : {}),
    });
    if (config.functions !== undefined) {
      refuseBadFunctions(config.functions, {
        label: `defineHttpSteps("${name}")`,
        ...(callSite ? { location: callSite } : {}),
      });
    }
    if (config.envelope !== undefined) {
      refuseBadEnvelope(config.envelope, {
        label: `defineHttpSteps("${name}")`,
        ...(callSite ? { location: callSite } : {}),
      });
    }
  }
  if (!isRecord(config) || !isRecord(config.responses)) {
    throw httpStepsError("AM4501", `defineHttpSteps("${name}"): "responses" must be a non-empty record mapping slot keys to business phrases.`, callSite ? { location: callSite } : undefined);
  }
  if (config.http !== undefined) {
    refuseBadClientChoice(config.http, anchorNode, `defineHttpSteps("${name}")`, callSite);
    if (config.clients !== undefined) {
      throw httpStepsError("AM4501", `defineHttpSteps("${name}") takes "http" or "clients", not both.`, callSite ? { location: callSite } : undefined);
    }
  }
  // What `with(...)` chose wins over the config's `http`, whichever of the two ways it chose.
  const httpChoice = clientOverride?.http ?? (clientOverride?.clients ? undefined : config.http);
  const responseEntries = Object.entries(config.responses);
  if (responseEntries.length === 0) {
    throw httpStepsError("AM4501", `defineHttpSteps("${name}"): "responses" must declare at least one response phrase.`, callSite ? { location: callSite } : undefined);
  }

  const stateDecl: Record<string, ReturnType<typeof response<HTTPResponse<unknown>>>> = {};
  const responseKeys = new Set<string>();
  for (const [key, phrase] of responseEntries) {
    if (typeof phrase !== "string" || phrase.trim() === "") {
      throw httpStepsError("AM4501", `defineHttpSteps("${name}"): responses.${key} must be a non-empty business phrase.`, callSite ? { location: callSite } : undefined);
    }
    refuseUniqueName(`defineHttpSteps("${name}"): responses.${key}`, key, callSite);
    responseKeys.add(key);
    stateDecl[key] = response<HTTPResponse<unknown>>(phrase);
  }

  const givenSpecs: readonly HttpSpecRef[] = [
    ...(config.spec ? [config.spec] : []),
    ...(config.specs ?? []),
    ...(clientOverride?.specs ?? []),
  ];
  const staticSpecs = givenSpecs.filter((spec): spec is HttpSpec => typeof spec !== "string");
  // A spec given by name is loaded when a scenario first needs it (a file cannot be read while this one loads), so what a
  // spec object gets at load time, its operations checked and their routes read, a name gets when the step first runs.
  const namedSpecs = givenSpecs.filter((spec): spec is string => typeof spec === "string");
  for (const specName of namedSpecs) {
    checkSpecName(specName);
  }

  const envKeysNeeded = new Set<string>();
  const customMatchersNeeded = new Set<string>();

  const actionEntries = Object.entries(config.actions ?? {});
  const checkEntries = Object.entries(config.checks ?? {});

  interface PreparedAction {
    readonly expression: string;
    readonly keywords: readonly ("Given" | "When")[];
    readonly argNames: readonly string[];
    readonly def: ActionDef;
    readonly parsedRequest?: { readonly method: HTTPMethod; readonly routeTemplate: string };
    readonly staticOperationMethod?: HTTPMethod;
    readonly staticOperationRoute?: string;
    readonly routeVars: readonly string[];
    readonly succeeds: ParsedStatus;
    readonly fails: ParsedStatus;
    readonly schemas: ReturnType<typeof compileActionSchemas>;
  }

  const preparedActions: PreparedAction[] = [];

  const sites = entrySites(source);
  const siteOf = (expression: string): { readonly source: SourceRef | undefined; readonly callSite: string | undefined } => {
    const at = sites(expression);
    return {
      source: at,
      callSite: at?.file === undefined ? callSite : at.line === undefined ? at.file : `${at.file}:${at.line}`,
    };
  };

  for (const [expression, def] of actionEntries) {
    const { callSite } = siteOf(expression);
    const locOpt = callSite ? { location: callSite } : undefined;
    // Every key of an action is optional to the compiler, so the shape is checked on the value as it arrived.
    if (!isRecord(def as unknown)) {
      throw httpStepsError("AM4501", `defineHttpSteps("${name}"): action "${expression}" must be an object.`, locOpt);
    }
    const isCall = def.call !== undefined;
    refuseUnknownKeys(def, {
      label: `'${expression}'`,
      where: "an action",
      takes: "An action takes",
      known: isCall ? CALL_ACTION_KEYS : REQUEST_ACTION_KEYS,
      ...(isCall ? { hints: CALL_ACTION_HINTS } : {}),
      ...(callSite ? { location: callSite } : {}),
    });
    if (isRecord(def.table)) {
      refuseUnknownKeys(def.table, {
        label: `'${expression}'`,
        where: "a table",
        takes: "A table takes",
        known: TABLE_KEYS,
        ...(callSite ? { location: callSite } : {}),
      });
    }
    const targetCount =
      (def.request !== undefined ? 1 : 0) +
      (def.operation !== undefined ? 1 : 0) +
      (def.call !== undefined ? 1 : 0);
    if (targetCount !== 1) {
      throw httpStepsError(
        "AM4501",
        `'${expression}': an action must specify exactly one of "request", "operation", or "call".`,
        locOpt
      );
    }
    if (def.storeAs !== undefined && (typeof def.storeAs !== "string" || !responseKeys.has(def.storeAs))) {
      const available = [...responseKeys].join(", ");
      throw httpStepsError(
        "AM4501",
        `'${expression}': unknown storeAs "${String(def.storeAs)}". Declared responses: ${available}.${didYouMean(String(def.storeAs), responseKeys)}`,
        locOpt
      );
    }

    if (def.mustSucceed !== undefined && typeof def.mustSucceed !== "boolean") {
      throw httpStepsError("AM4501", `'${expression}': "mustSucceed" must be true or false.`, locOpt);
    }

    if (def.envelope !== undefined) {
      refuseBadEnvelope(def.envelope, { label: `'${expression}'`, ...locOpt });
    }
    if (def.message !== undefined && def.body !== undefined) {
      throw httpStepsError(
        "AM4501",
        `'${expression}': an action has a "body" (sent as it is) or a "message" (wrapped in the envelope), not both.`,
        locOpt
      );
    }
    if (def.message === undefined) {
      const stray = def.attributes !== undefined ? "attributes" : def.envelope !== undefined ? "envelope" : undefined;
      if (stray !== undefined) {
        throw httpStepsError("AM4501", `'${expression}': "${stray}" goes with a "message", and the action has none.`, locOpt);
      }
    } else if (def.envelope === undefined && config.envelope === undefined) {
      throw httpStepsError(
        "AM4501",
        `'${expression}': the action sends a "message" and there is no envelope to wrap it in. Give the config or the action one, such as envelope: ${EXAMPLE_ENVELOPE}.`,
        locOpt
      );
    }

    const argNames = resolveArgNames(expression, def.args, callSite);
    const argSet = new Set(argNames);
    const keywordsRaw = def.keyword ?? "When";
    const keywords = Array.isArray(keywordsRaw) ? keywordsRaw : [keywordsRaw];
    if (keywords.some((kw) => kw !== "Given" && kw !== "When")) {
      throw httpStepsError(
        "AM4501",
        `'${expression}': action keyword must be "Given", "When", or ["Given", "When"].`,
        locOpt
      );
    }

    let parsedRequest: { readonly method: HTTPMethod; readonly routeTemplate: string } | undefined;
    let staticOperationMethod: HTTPMethod | undefined;
    let staticOperationRoute: string | undefined;
    let routeVars: readonly string[] = [];
    let defaultSucceeds = parseStatusInput("2xx");

    if (def.request !== undefined) {
      parsedRequest = parseRequestTarget(def.request, expression, callSite);
      routeVars = extractRouteVars(parsedRequest.routeTemplate);
    } else if (def.operation !== undefined) {
      if (typeof def.operation !== "string" || def.operation.trim() === "") {
        throw httpStepsError("AM4501", `'${expression}': "operation" must be a non-empty operationId string.`, locOpt);
      }
      // With a name in the list the spec objects are only some of the specs, so the operation is looked for in all of them
      // when the step first runs (`namedOperation`), not here against the objects alone.
      if (staticSpecs.length > 0 && namedSpecs.length === 0) {
        const op = validateStaticOperation(def.operation, staticSpecs, expression, callSite);
        staticOperationMethod = op.method.toUpperCase() as HTTPMethod;
        staticOperationRoute = op.path;
        routeVars = extractRouteVars(op.path);
        defaultSucceeds = defaultSucceedsFromOperation(op);
      }
    } else if (typeof def.call !== "function") {
      throw httpStepsError("AM4501", `'${expression}': "call" must be a function.`, locOpt);
    }

    if (typeof def.path !== "function") {
      const pathKeys = new Set(Object.keys(def.path ?? {}));
      for (const routeVar of routeVars) {
        if (!pathKeys.has(routeVar) && !argSet.has(routeVar)) {
          throw httpStepsError(
            "AM4502",
            `'${expression}': route "${parsedRequest?.routeTemplate ?? staticOperationRoute}" has parameter {${routeVar}}, which has no value. Add "path: { ${routeVar}: ... }" or include "${routeVar}" in args.`,
            locOpt
          );
        }
      }
    }

    for (const part of [def.path, def.query, def.headers, def.body, def.message, def.attributes]) {
      if (part !== undefined && typeof part !== "function") {
        const { envKeys } = validateTemplatePlaceholders(part, {
          stepLabel: expression,
          ...(callSite ? { location: callSite } : {}),
          argNames: argSet,
          responseKeys,
          ...(config.functions ? { functions: config.functions } : {}),
        });
        for (const k of envKeys) envKeysNeeded.add(k);
      }
    }

    const succeeds = def.succeeds !== undefined ? parseStatusInput(def.succeeds, `'${expression}' succeeds`, callSite) : defaultSucceeds;
    const fails = def.fails !== undefined ? parseStatusInput(def.fails, `'${expression}' fails`, callSite) : parseStatusInput("4xx");
    const schemas = compileActionSchemas(def.returns, expression, callSite);

    preparedActions.push({
      expression,
      keywords: keywords as readonly ("Given" | "When")[],
      argNames,
      def,
      ...(parsedRequest ? { parsedRequest } : {}),
      ...(staticOperationMethod ? { staticOperationMethod } : {}),
      ...(staticOperationRoute ? { staticOperationRoute } : {}),
      routeVars,
      succeeds,
      fails,
      schemas,
    });
  }

  interface PreparedCheck {
    readonly expression: string;
    readonly argNames: readonly string[];
    readonly def: CheckDef;
    readonly parsedStatus?: ParsedStatus;
  }

  const preparedChecks: PreparedCheck[] = [];

  for (const [expression, def] of checkEntries) {
    const { callSite } = siteOf(expression);
    const locOpt = callSite ? { location: callSite } : undefined;
    if (!isRecord(def)) {
      throw httpStepsError("AM4501", `defineHttpSteps("${name}"): check "${expression}" must be an object.`, locOpt);
    }
    refuseUnknownKeys(def, {
      label: `'${expression}'`,
      where: "a check",
      takes: "A check takes",
      known: CHECK_KEYS,
      ...(callSite ? { location: callSite } : {}),
    });
    if (isRecord(def.table)) {
      refuseUnknownKeys(def.table, {
        label: `'${expression}'`,
        where: "a table",
        takes: "A table takes",
        known: TABLE_KEYS,
        ...(callSite ? { location: callSite } : {}),
      });
    }
    if (typeof def.response !== "string" || !responseKeys.has(def.response)) {
      const available = [...responseKeys].join(", ");
      throw httpStepsError(
        "AM4501",
        `'${expression}': unknown response "${String(def.response)}". Declared responses: ${available}.${didYouMean(String(def.response), responseKeys)}`,
        locOpt
      );
    }
    if (
      def.status === undefined &&
      def.matches === undefined &&
      def.contains === undefined &&
      def.header === undefined &&
      def.check === undefined
    ) {
      throw httpStepsError(
        "AM4501",
        `'${expression}': check must specify at least one of "status", "matches", "contains", "header", or "check".`,
        locOpt
      );
    }
    if (def.check !== undefined && typeof def.check !== "function") {
      throw httpStepsError("AM4501", `'${expression}': "check" must be a function.`, locOpt);
    }
    if (def.message !== undefined) {
      const written: unknown = def.message;
      if (isRecord(written)) {
        refuseUnknownKeys(written, {
          label: `'${expression}'`,
          where: '"message"',
          takes: '"message" takes',
          known: CHECK_MESSAGE_KEYS,
          ...(callSite ? { location: callSite } : {}),
        });
      }
      const at = isRecord(written) ? written["at"] : undefined;
      if (written !== true && !(typeof at === "string" && at.trim() !== "")) {
        throw httpStepsError("AM4501", `'${expression}': "message" must be true or { at: "<path in the response body>" }.`, locOpt);
      }
      if (def.matches === undefined && def.contains === undefined && def.check === undefined) {
        throw httpStepsError(
          "AM4501",
          `'${expression}': "message" changes what "matches", "contains" and "check" read, and the check has none of them.`,
          locOpt
        );
      }
      if (config.envelope === undefined) {
        throw httpStepsError(
          "AM4501",
          `'${expression}': the check reads a "message" and there is no envelope to unwrap it with. Give the config one, such as envelope: ${EXAMPLE_ENVELOPE}.`,
          locOpt
        );
      }
    }

    const argNames = resolveArgNames(expression, def.args, callSite);
    const argSet = new Set(argNames);
    const parsedStatus =
      def.status !== undefined ? parseStatusInput(def.status, `'${expression}' status`, callSite) : undefined;

    for (const part of [def.matches, def.contains, def.header]) {
      if (part !== undefined) {
        const { envKeys } = validateTemplatePlaceholders(part, {
          stepLabel: expression,
          ...(callSite ? { location: callSite } : {}),
          argNames: argSet,
          responseKeys,
          ...(config.functions ? { functions: config.functions } : {}),
        });
        for (const k of envKeys) envKeysNeeded.add(k);

        const { customMatchers } = validateStaticMarkers(part, {
          ...(config.schemas ? { schemas: config.schemas } : {}),
          stepLabel: expression,
          ...(callSite ? { location: callSite } : {}),
        });
        for (const m of customMatchers) customMatchersNeeded.add(m);
      }
    }

    preparedChecks.push({
      expression,
      argNames,
      def,
      ...(parsedStatus ? { parsedStatus } : {}),
    });
  }

  /**
   * A mapped step may take a table or a doc string, and says what it does with them in its own definition: both are
   * declared, and optional (data-tables DT4), so a step without one runs as it did.
   */
  const CUSTOM_STEP_DATA: StepOptions = { table: tableOf().optional(), docString: docStringOf().optional() };

  const registerSteps = (stepsApi: {
    Given: (expression: string, options: StepOptions, handler: (...args: unknown[]) => unknown) => void;
    When: (expression: string, options: StepOptions, handler: (...args: unknown[]) => unknown) => void;
    Then: (expression: string, options: StepOptions, handler: (...args: unknown[]) => unknown) => void;
    state: Record<string, StateHandle<HTTPResponse<unknown>>>;
  }) => {
    const responseHandles = stepsApi.state;

    const buildTemplateCtx = (
      world: Record<string, unknown>,
      stepCtx: InternalStepContext | undefined,
      stepLabel: string,
      argRecord: Readonly<Record<string, unknown>>,
      hasTable: boolean,
      parsedTable: unknown,
      hasDocString: boolean,
      parsedDocString: unknown
    ): TemplateRuntimeContext => {
      const env = ((world["env"] as Readonly<Record<string, unknown>> | undefined) ?? {});
      return {
        args: argRecord,
        hasTable,
        table: parsedTable,
        hasDocString,
        docString: parsedDocString,
        env,
        ...uniqueOf(world),
        stepLabel,
        ...(callSite ? { location: callSite } : {}),
        ...(config.functions ? { functions: config.functions } : {}),
        readFile: (fileName, ctx) => readPayloadFile(fileName, { confine: true }, ctx),
        getResponse(key: string): StoredResponseRef | undefined {
          const handle = responseHandles[key];
          if (!handle) {
            return undefined;
          }
          const resp = handle.get();
          const phrase = config.responses[key] ?? key;
          const exchange = stepCtx ? getExchange(stepCtx.raw, phrase) : undefined;
          return {
            response: resp,
            phrase,
            ...(exchange?.stepText ? { stepText: exchange.stepText } : {}),
          };
        },
      };
    };

    const readResponsesSnapshot = (): Readonly<Record<string, HTTPResponse<unknown>>> => {
      const out: Record<string, HTTPResponse<unknown>> = {};
      for (const [key, handle] of Object.entries(responseHandles)) {
        Object.defineProperty(out, key, {
          enumerable: true,
          get: () => handle.get(),
        });
      }
      return out;
    };

    for (const action of preparedActions) {
      const { callSite, source: entrySource } = siteOf(action.expression);
      const actionHandler = async (...rawArgs: unknown[]) => {
        const world = (rawArgs[rawArgs.length - 1] ?? {}) as Record<string, unknown>;
        const stepArgs = rawArgs.slice(0, rawArgs.length - 1);
        const argRecord: Record<string, unknown> = {};
        action.argNames.forEach((argName, idx) => {
          argRecord[argName] = stepArgs[idx];
        });

        const stepCtx = getStepContext(world);
        const parameterTypes = stepCtx?.chain.flatMap((node) => node.own.parameterTypes) ?? config.parameterTypes ?? [];
        const rawTable = extractRawTable(world["table"]);
        const hasTable = rawTable !== undefined;
        const parsedTable = hasTable
          ? await parseStepTable(rawTable, {
              stepLabel: action.expression,
              ...(callSite ? { location: callSite } : {}),
              ...(config.fields ? { fields: config.fields } : {}),
              ...(action.def.table ? { config: action.def.table } : {}),
              parameterTypes,
              world,
              ...(stepCtx ? { prepare: (source: (...args: never[]) => unknown) => stepCtx.prepareFixtures?.(source) } : {}),
            })
          : undefined;

        // What code is handed (`call`, a function mapping, a function in a placeholder): the same cells, as plain values.
        // `#null` is `null` and a `#notpresent` key is left out. The table is read once, and a column type runs once.
        const tableForCode = hasTable ? plainValue(parsedTable) : undefined;

        const docInfo = stepCtx?.docStringInfo() ?? docStringOnWorld(world);
        const hasDocString = docInfo !== undefined;
        const parsedDocString = parseRequestDocString(docInfo, action.expression, callSite);

        const templateCtx = buildTemplateCtx(
          world,
          stepCtx,
          action.expression,
          argRecord,
          hasTable,
          parsedTable,
          hasDocString,
          parsedDocString
        );
        const escapeCtx = buildEscapeContext(world, {
          args: argRecord,
          table: tableForCode,
          rawTable,
          docString: plainValue(parsedDocString),
          responses: readResponsesSnapshot(),
        });

        const startedAt = performance.now();
        let res: HTTPResponse<unknown>;
        let resolvedTargetLabel: string | undefined;
        let effectiveSucceeds = action.succeeds;

        if (action.def.call) {
          res = await action.def.call(escapeCtx);
        } else {
          const explicitClient =
            typeof httpChoice === "string"
              ? { name: httpChoice, ...(clientOverride?.http !== undefined && clientOverride.space ? { space: clientOverride.space } : {}) }
              : undefined;
          const explicitClients = clientOverride?.clients ?? config.clients;
          // A client given as one, or read from the world, needs no fixture to be looked for.
          const given =
            httpChoice === undefined || typeof httpChoice === "string"
              ? undefined
              : await givenClient(httpChoice, world, action.expression, callSite);

          let client: HTTP;
          let method: HTTPMethod;
          let routeTemplate: string;

          if (action.parsedRequest) {
            const targetClient =
              explicitClient ??
              (explicitClients?.[0]
                ? { name: explicitClients[0] }
                : { name: "http" });
            const candidates =
              given ??
              (await discoverCandidateClients(world, stepCtx, {
                explicitClient: targetClient,
                stepLabel: action.expression,
                ...(callSite ? { location: callSite } : {}),
              }));
            if (candidates.length === 0) {
              throw httpStepsError(
                "AM4501",
                `'${action.expression}': no HTTP client fixture found on node "${stepCtx?.node ?? "unknown"}". Add "http: httpClient(...)" or attach ".with({ http: "<fixture>" })".`,
                callSite ? { location: callSite } : undefined
              );
            }
            const chosen = candidates[0] as { readonly name: string; readonly client: HTTP };
            client = chosen.client;
            method = action.parsedRequest.method;
            routeTemplate = action.parsedRequest.routeTemplate;
            resolvedTargetLabel = action.def.request;
          } else {
            const candidates =
              given ??
              (await discoverCandidateClients(world, stepCtx, {
                ...(explicitClient ? { explicitClient } : {}),
                ...(explicitClients ? { explicitClients } : {}),
                stepLabel: action.expression,
                ...(callSite ? { location: callSite } : {}),
              }));
            await resolveClientSpecs(candidates);
            const selectedSpecLessClient =
              candidates.length === 1 && candidates[0]?.client.getSpec() === undefined
                ? candidates[0]
                : undefined;
            // The pack's own specs given by name are loaded now, and the operation found in them as it would have been at load.
            const named =
              namedSpecs.length > 0 && action.staticOperationMethod === undefined
                ? await namedOperation(namedSpecs, staticSpecs, action.def.operation as string, action.expression, callSite)
                : undefined;
            const staticMethod = action.staticOperationMethod ?? named?.method;
            const staticRoute = action.staticOperationRoute ?? named?.path;
            if (selectedSpecLessClient && staticMethod !== undefined && staticRoute !== undefined) {
              client = selectedSpecLessClient.client;
              method = staticMethod;
              routeTemplate = staticRoute;
              resolvedTargetLabel = action.def.operation;
              if (named && action.def.succeeds === undefined) {
                effectiveSucceeds = defaultSucceedsFromOperation(named.operation);
              }
            } else {
              const routed = resolveOperationRoute(
                action.def.operation as string,
                candidates,
                action.expression,
                callSite
              );
              client = routed.client;
              method = routed.operation.method.toUpperCase() as HTTPMethod;
              routeTemplate = routed.operation.path;
              resolvedTargetLabel = action.def.operation;
              if (action.def.succeeds === undefined) {
                effectiveSucceeds = defaultSucceedsFromOperation(routed.operation);
              }
            }
          }

          const pathValuesRaw =
            typeof action.def.path === "function"
              ? finishRequestValue(action.def.path(escapeCtx))
              : action.def.path !== undefined
                ? (finishRequestValue(resolveTemplate(action.def.path, templateCtx)) as Record<string, unknown>)
                : undefined;
          const routeValues: Record<string, unknown> = { ...argRecord, ...(pathValuesRaw ?? {}) };
          const segments = substituteRouteVars(routeTemplate, routeValues, action.expression, callSite);

          let derived = client.route(...segments).template(routeTemplate);

          const rawHeaders =
            action.def.headers === undefined
              ? undefined
              : typeof action.def.headers === "function"
                ? finishRequestValue(action.def.headers(escapeCtx))
                : (finishRequestValue(resolveTemplate(action.def.headers, templateCtx)) as Record<string, unknown>);

          if (action.def.query !== undefined) {
            const rawQuery =
              typeof action.def.query === "function"
                ? finishRequestValue(action.def.query(escapeCtx))
                : (finishRequestValue(resolveTemplate(action.def.query, templateCtx)) as Record<string, unknown>);
            if (isRecord(rawQuery)) {
              derived = derived.params(rawQuery);
            }
          }

          // A message is made as a body is, step table and markers included; only how it is put on the request differs.
          const written = action.def.message !== undefined ? action.def.message : action.def.body;
          let bodyPayload =
            written !== undefined
              ? typeof written === "function"
                ? written(escapeCtx)
                : resolveTemplate(written, templateCtx)
              : undefined;

          if (hasTable) {
            const bodyUsesTable = written !== undefined && typeof written !== "function" && referencesTablePlaceholder(written);
            const acceptsAutoTableBody =
              action.def.table !== undefined ||
              (method !== "GET" && method !== "HEAD");
            if ((!bodyUsesTable && acceptsAutoTableBody) || action.def.table?.fills !== undefined) {
              bodyPayload = applyTableToBody(bodyPayload, parsedTable, action.def.table?.fills);
            }
          }

          // The markers become what the request sends, once, after the placeholders are resolved and the table is merged in.
          // A body a function made (`body: (ctx) => ...`) is the function's own: it holds no marker unless it returns `absent`.
          bodyPayload = finishRequestValue(bodyPayload);

          if (action.def.message !== undefined) {
            const attributes =
              action.def.attributes === undefined
                ? undefined
                : messageAttributes(
                    typeof action.def.attributes === "function"
                      ? action.def.attributes(escapeCtx)
                      : resolveTemplate(action.def.attributes, templateCtx),
                    action.expression,
                    callSite
                  );
            derived = derived.message((action.def.envelope ?? config.envelope) as Envelope, {
              payload: bodyPayload,
              ...(attributes !== undefined ? { attributes } : {}),
            });
          } else if (bodyPayload !== undefined) {
            // Text and bytes are sent as they are (D-165): a base64 string, or a gzipped body, is not JSON.
            derived = typeof bodyPayload === "string" || isBytes(bodyPayload) ? derived.raw(bodyPayload) : derived.data(bodyPayload);
          }

          // Headers go on after the message, so that what the mapping says wins over what the envelope writes.
          if (action.def.withoutHeaders) {
            for (const headerName of action.def.withoutHeaders) {
              derived = derived.withoutHeader(headerName);
            }
          }
          if (isRecord(rawHeaders)) {
            const normalizedHeaders: Record<string, string | number | boolean | null | undefined> = {};
            for (const [k, v] of Object.entries(rawHeaders)) {
              normalizedHeaders[k] = v === undefined || v === null ? (v as null | undefined) : typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : String(v);
            }
            derived = derived.headers(normalizedHeaders);
          }

          for (const rule of action.schemas) {
            derived =
              rule.kind === "exact"
                ? derived.schema(rule.parser, rule.code as StatusCode)
                : derived.schema(rule.parser, { from: rule.from as StatusCode, to: rule.to as StatusCode });
          }

          res = await derived.throwOnServerError(false).fetchWith(method);
        }

        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        const { storeAs } = action.def;
        if (storeAs !== undefined) {
          responseHandles[storeAs]?.set(res);
        }

        const stepInfo = world["step"] as Partial<StepInfo> | undefined;
        const stepText = stepInfo?.text && stepInfo.text.trim() !== "" ? stepInfo.text : action.expression;
        // A response that is not stored has no phrase of its own: a failure calls it by the step that got it.
        const phrase = storeAs === undefined ? stepText : (config.responses[storeAs] ?? storeAs);
        const exchange: StoredExchange = {
          response: res,
          phrase,
          stepText,
          mappingName: name,
          ...(callSite ? { mappingLocation: callSite } : {}),
          ...(resolvedTargetLabel ? { requestTarget: resolvedTargetLabel } : {}),
          durationMs,
          succeeds: effectiveSucceeds,
          fails: action.fails,
        };
        if (stepCtx && storeAs !== undefined) {
          recordExchange(stepCtx.raw, exchange);
        }

        // A request made as setup must succeed, so that it fails here and not at a later check (D-171). The response is
        // stored and recorded first: the failure shows the exchange, and a soft node's later steps can still read it.
        const mustSucceed = action.def.mustSucceed ?? stepInfo?.type === "context";
        if (mustSucceed) {
          recordStatus(effectiveSucceeds, res, phrase, stepCtx?.assertionMode);
        }
        if (mustSucceed && !matchesStatus(res.status, effectiveSucceeds)) {
          const why =
            action.def.mustSucceed === true
              ? 'The action says "mustSucceed: true".'
              : 'A Given is setup, so its request must succeed. If this answer is expected, say "mustSucceed: false" on the action.';
          await reportCheckFailure(stepCtx, {
            ...(callSite ? { mappingLocation: callSite } : {}),
            phrase,
            summary: `must have status ${describeStatus(effectiveSucceeds)}`,
            detail: `expected status ${describeStatus(effectiveSucceeds)}, received ${formatStatus(res.status, res.statusText)}\n${why}`,
            response: res,
            ...(stepCtx ? { exchange } : {}),
          });
        }
      };

      const wrappedFns = collectWrappingFns([
        action.def.call,
        action.def.path,
        action.def.query,
        action.def.headers,
        action.def.body,
        action.def.message,
        action.def.attributes,
        // The fixtures a selector reads are resolved for the step, as those of the mapping's own functions are.
        action.def.call === undefined ? httpChoice : undefined,
      ]);
      if (wrappedFns.length > 0) {
        Object.defineProperty(actionHandler, WRAPS_SYMBOL, { value: wrappedFns });
      }

      withStepSource(entrySource, () => {
        for (const keyword of action.keywords) {
          stepsApi[keyword](action.expression, CUSTOM_STEP_DATA, actionHandler);
        }
      });
    }

    for (const check of preparedChecks) {
      const { callSite, source: entrySource } = siteOf(check.expression);
      const checkHandler = async (...rawArgs: unknown[]) => {
        const world = (rawArgs[rawArgs.length - 1] ?? {}) as Record<string, unknown>;
        const stepArgs = rawArgs.slice(0, rawArgs.length - 1);
        const argRecord: Record<string, unknown> = {};
        check.argNames.forEach((argName, idx) => {
          argRecord[argName] = stepArgs[idx];
        });

        const stepCtx = getStepContext(world);
        const handle = responseHandles[check.def.response];
        const res = (handle as StateHandle<HTTPResponse<unknown>>).get();
        const phrase = config.responses[check.def.response] ?? check.def.response;
        const exchange = stepCtx ? getExchange(stepCtx.raw, phrase) : undefined;

        const parameterTypes = stepCtx?.chain.flatMap((node) => node.own.parameterTypes) ?? config.parameterTypes ?? [];
        const rawTable = extractRawTable(world["table"]);
        const hasTable = rawTable !== undefined;
        const parsedTable = hasTable
          ? await parseStepTable(rawTable, {
              stepLabel: check.expression,
              ...(callSite ? { location: callSite } : {}),
              ...(config.fields ? { fields: config.fields } : {}),
              ...(check.def.table ? { config: check.def.table } : {}),
              parameterTypes,
              world,
              ...(stepCtx ? { prepare: (source: (...args: never[]) => unknown) => stepCtx.prepareFixtures?.(source) } : {}),
            })
          : undefined;

        const tableForCode = hasTable ? plainValue(parsedTable) : undefined;

        // With `message`, `matches`, `contains` and `check` read the message the response carries.
        const at = typeof check.def.message === "object" ? check.def.message.at : undefined;
        const read = check.def.message === undefined ? undefined : readMessage(config.envelope as Envelope, res, at);
        const message = read?.ok === true ? read.message : undefined;
        const subject = message === undefined ? res : payloadAsResponse(message);

        const docInfo = stepCtx?.docStringInfo() ?? docStringOnWorld(world);
        const hasDocString = docInfo !== undefined;
        const parsedDocString = parseCheckDocString(docInfo, check.expression, subject, callSite);

        const templateCtx = buildTemplateCtx(
          world,
          stepCtx,
          check.expression,
          argRecord,
          hasTable,
          // The table as read, as a request has it: interpolation and functions get its plain view, and only a value
          // that is compiled as a matcher gets the matchers' words (see `compileExpectedTemplate`).
          parsedTable,
          hasDocString,
          parsedDocString
        );

        const nodeMatchers = collectVisibleMatchers(stepCtx);

        const markerCtx: MarkerRuntimeContext = {
          ...(config.schemas ? { schemas: config.schemas } : {}),
          nodeMatchers,
          stepLabel: check.expression,
          ...(callSite ? { location: callSite } : {}),
        };

        const reportFailure = async (summary: string, detail: string): Promise<void> => {
          await reportCheckFailure(stepCtx, {
            ...(callSite ? { mappingLocation: callSite } : {}),
            phrase,
            summary,
            detail,
            response: res,
            ...(exchange ? { exchange } : {}),
            ...(site === undefined ? {} : { messageAt: site }),
          });
        };

        const masking = maskingOfExchange(res, exchange);
        const site = check.def.message === undefined ? undefined : { envelope: config.envelope as Envelope, ...(at !== undefined ? { at } : {}) };
        const bodySides = (expected: unknown, step: "matches" | "contains") => () => ({
          matcher: "toEqual" as const,
          step,
          actual: subject.data,
          shown: shownSubject(res, site, masking),
          expected,
        });
        const bodyComparison = (error: unknown, expected: unknown, step: "matches" | "contains"): string =>
          formatEnsureFailureDetail(maskedComparison(error, bodySides(expected, step), masking));
        const mode = stepCtx?.assertionMode;
        if (check.parsedStatus !== undefined) {
          recordStatus(check.parsedStatus, res, phrase, stepCtx?.assertionMode);
        }
        if (check.parsedStatus !== undefined && !matchesStatus(res.status, check.parsedStatus)) {
          await reportFailure(
            `must have status ${describeStatus(check.parsedStatus)}`,
            `expected status ${describeStatus(check.parsedStatus)}, received ${formatStatus(res.status, res.statusText)}`
          );
        }

        if (check.def.header !== undefined) {
          for (const [headerName, rawExpected] of Object.entries(check.def.header)) {
            const actualValue = res.headers[headerName.toLowerCase()];
            const expectedValue = compileExpectedTemplate(rawExpected, "matches", templateCtx, markerCtx);
            const recorded = {
              label: `header "${headerName}" of ${phrase}`,
              mode,
              name: headerName,
              actual: actualValue,
              expected: expectedValue,
              masking,
            };
            try {
              unrecorded(() => ensure(actualValue).toEqual(expectedValue));
              recordHeader(recorded);
            } catch (error) {
              const detail = formatEnsureFailureDetail(maskedHeaderComparison(error, headerName, actualValue, expectedValue, masking));
              recordHeader({ ...recorded, failure: detail });
              await reportFailure(`header "${headerName}" mismatch`, detail);
            }
          }
        }

        const messageName = at === undefined ? "response message" : `message at "${at}"`;
        const bodyLabel = `${check.def.message === undefined ? "body" : at === undefined ? "message" : `message at "${at}"`} of ${phrase}`;
        if (read?.ok === false) {
          const detail = shownUnreadable(res, site as NonNullable<typeof site>, masking, read.detail);
          if (check.def.matches !== undefined || check.def.contains !== undefined) {
            recordCheck({ matcher: "body", label: bodyLabel, mode: mode ?? "hard", passed: false, withheld: true, message: detail });
          }
          await reportFailure(`${messageName} could not be read`, detail);
          return;
        }
        const bodyName = message === undefined ? "body" : messageName;
        const comparable = (template: unknown): void =>
          message === undefined ? assertComparable(res, template) : assertPayloadComparable(message.payload, template);

        if (check.def.matches !== undefined) {
          const expectedBody = compileExpectedTemplate(check.def.matches, "matches", templateCtx, markerCtx);
          const recorded = {
            label: bodyLabel,
            mode,
            comparison: bodySides(expectedBody, "matches"),
            masking,
          };
          try {
            comparable(check.def.matches);
            unrecorded(() => ensure(subject.data).toEqual(expectedBody));
            recordBody(recorded);
          } catch (error) {
            const detail = bodyComparison(error, expectedBody, "matches");
            recordBody({ ...recorded, failure: detail });
            await reportFailure(`${bodyName} must match expected payload`, detail);
          }
        }

        if (check.def.contains !== undefined) {
          const expectedSubset = compileExpectedTemplate(check.def.contains, "contains", templateCtx, markerCtx);
          const recorded = {
            label: bodyLabel,
            mode,
            comparison: bodySides(expectedSubset, "contains"),
            masking,
            contains: true,
          };
          try {
            comparable(check.def.contains);
            unrecorded(() => ensure(subject.data).toEqual(expectedSubset));
            recordBody(recorded);
          } catch (error) {
            const detail = bodyComparison(error, expectedSubset, "contains");
            recordBody({ ...recorded, failure: detail });
            await reportFailure(`${bodyName} must contain expected values`, detail);
          }
        }

        if (check.def.check !== undefined) {
          const escapeCtx = buildEscapeContext(world, {
            args: argRecord,
            table: tableForCode,
            rawTable,
            docString: parsedDocString,
            responses: readResponsesSnapshot(),
            ...(message !== undefined ? { message } : {}),
          });
          try {
            // What the check asserts about the response is masked by the step's failure only, so records carry no value.
            await withoutValues(() => check.def.check?.(res, escapeCtx));
          } catch (error) {
            const carried = message === undefined || site === undefined ? undefined : { site, message };
            await reportFailure(
              "custom check failed",
              formatEnsureFailureDetail(maskedCheckFailure(error, () => readableBy(res, readResponsesSnapshot(), carried), masking))
            );
          }
        }
      };

      const wrappedCheckFns = collectWrappingFns([check.def.check]);
      if (wrappedCheckFns.length > 0) {
        Object.defineProperty(checkHandler, WRAPS_SYMBOL, { value: wrappedCheckFns });
      }

      withStepSource(entrySource, () => stepsApi.Then(check.expression, CUSTOM_STEP_DATA, checkHandler));
    }
  };

  // The tree registers the steps here, on the project's behalf: each is located where the project wrote its entry (or else
  // called `defineHttpSteps`), not at the line of this package that registers it.
  const innerPack = withStepSource(source, () =>
    anchorNode
      ? defineStepPack(anchorNode, name, { state: stateDecl }, registerSteps as never)
      : defineStepPack(
          name,
          {
            ...(config.parameterTypes ? { requires: { parameterTypes: config.parameterTypes } } : {}),
            state: stateDecl,
          },
          registerSteps as never
        )
  );

  const meta = readPack(innerPack) as PackMeta;

  const wrapper: Record<string | symbol, unknown> = {
    kind: "stepPack",
    name,
    state: innerPack.state,
    with(rawOptions: HttpStepsWithOptions) {
      // The refusals name the line that makes this copy, not the line that defined the pack (as tier 1 does). The copy's
      // steps keep the definition's source below: that is where the mapping is written.
      const withSite = captureMappingSite()?.location;
      if (!isRecord(rawOptions)) {
        throw httpStepsError("AM4501", `${name}.with(...) expects { http: "<client>" } or { clients: [...] }.`, withSite ? { location: withSite } : undefined);
      }
      refuseUnknownKeys(rawOptions, {
        label: `${name}.with(...)`,
        where: "the options",
        takes: "The options take",
        known: DEFINED_WITH_KEYS,
        ...(withSite ? { location: withSite } : {}),
      });
      const options = rawOptions as HttpStepsWithOptions;
      if (options.http !== undefined && typeof options.http !== "string") {
        refuseBadClientChoice(options.http, anchorNode, `${name}.with(...)`, withSite);
      }
      const nextName =
        typeof options.name === "string" && options.name.trim() !== ""
          ? options.name.trim()
          : typeof options.http === "string" && options.http !== ""
            ? `${name}:${options.http}`
            : options.clients && options.clients.length > 0
              ? `${name}:${options.clients.join("+")}`
              : `${name}:derived`;
      return buildHttpStepsPack(anchorNode, nextName, config, callSite, source, {
        ...(options.http ? { http: options.http } : {}),
        ...(options.space ? { space: options.space } : {}),
        ...(options.clients ? { clients: options.clients } : {}),
        ...(options.specs ? { specs: options.specs } : {}),
      });
    },
  };

  Object.defineProperty(wrapper, PACK_SYMBOL, { value: meta, enumerable: false });
  registerPackAttachHook(wrapper, (attachCtx: PackAttachContext) => {
    const nodeEnv = new Set(attachCtx.envKeys);
    for (const envKey of envKeysNeeded) {
      if (!nodeEnv.has(envKey)) {
        throw httpStepsError(
          "AM4502",
          `step pack "${name}" uses "#(env.${envKey})", which is not declared in "${attachCtx.node}"'s env.${didYouMean(envKey, attachCtx.envKeys)}`,
          callSite ? { location: callSite } : undefined
        );
      }
    }
    const nodeMatchers = new Set(attachCtx.matchers);
    for (const matcherName of customMatchersNeeded) {
      if (!nodeMatchers.has(matcherName)) {
        const allKnown = [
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
          ...attachCtx.matchers.map((m) => `#${m}`),
        ];
        throw httpStepsError(
          "AM4504",
          `step pack "${name}" uses marker "#${matcherName}", which is not a built-in marker or registered in assertions.matchers on "${attachCtx.node}".${didYouMean(`#${matcherName}`, allKnown)}`,
          callSite ? { location: callSite } : undefined
        );
      }
    }
  });

  return Object.freeze(wrapper) as unknown as AnyHttpStepsPack;
}

/**
 * Define a reusable pack of mapped business-language HTTP steps (Tier 2).
 *
 * Attach the returned pack to any suite-tree node via `use: [pack]`, or re-target it to a
 * named per-service fixture via `pack.with({ http: "backOffice" })`. The first argument may be a suite-tree node,
 * which types the mapping's world.
 *
 * @example
 * ```ts
 * import { defineHttpSteps } from "@autometa/http/steps";
 *
 * export const orderSteps = defineHttpSteps("orders", {
 *   responses: { order: "Place Order" },
 *   actions: {
 *     "I order a {word}": { args: ["drink"], request: "POST /orders", body: { drink: "#(drink)" }, storeAs: "order" },
 *   },
 *   checks: {
 *     "the order is accepted": { response: "order", status: 201 },
 *   },
 * });
 * ```
 */
export function defineHttpSteps<
  N extends string,
  R extends ResponseMap,
  PT extends readonly ParameterType[] = readonly [],
  Sp extends HttpSpecRef | undefined = undefined,
  Sps extends readonly HttpSpecRef[] | undefined = undefined,
  const C extends readonly string[] | undefined = undefined,
>(
  name: N,
  config: DefineHttpStepsConfig<R, UnanchoredWorldNeed<C, Sp, Sps> & Record<string, unknown>, PT, Sp, Sps, C>
): HttpStepsPack<N, UnanchoredWorldNeed<C, Sp, Sps>, UnanchoredParamMap<PT>, R>;
export function defineHttpSteps<
  N extends string,
  A extends AnyNode,
  R extends ResponseMap,
  Sp extends HttpSpecRef | undefined = undefined,
  Sps extends readonly HttpSpecRef[] | undefined = undefined,
  const C extends readonly string[] | undefined = undefined,
>(
  anchor: A,
  name: N,
  config: DefineAnchoredHttpStepsConfig<R, StepWorld<A["~spec"]>, readonly ParameterType[], Sp, Sps, C>
): HttpStepsPack<N, AnchoredWorldNeed<StepWorld<A["~spec"]>, C>, ParamMap<A["~spec"]>, R, StepWorld<A["~spec"]>>;
export function defineHttpSteps(...args: unknown[]): AnyHttpStepsPack {
  const site = captureMappingSite();
  const callSite = site?.location;
  const source = site?.source;
  const maybeNode = args[0] as { kind?: unknown } | undefined;
  const isNodeAnchor =
    typeof maybeNode === "object" &&
    maybeNode !== null &&
    (maybeNode.kind === "root" || maybeNode.kind === "group" || maybeNode.kind === "module");

  if (isNodeAnchor) {
    const anchorNode = args[0] as AnyNode;
    const name = args[1] as string;
    const config = args[2] as AnyHttpStepsConfig;
    return buildHttpStepsPack(anchorNode, name, config, callSite, source);
  }
  const name = args[0] as string;
  const config = args[1] as AnyHttpStepsConfig;
  return buildHttpStepsPack(undefined, name, config, callSite, source);
}

/** Whether a status expectation names success statuses (below 400), failure statuses (400 and above), or both. */
type StatusFamily = "success" | "failure" | "mixed";

function statusFamily(expected: ParsedStatus): StatusFamily {
  switch (expected.kind) {
    case "exact":
      return expected.code >= 400 ? "failure" : "success";
    case "class":
      return expected.prefix >= 4 ? "failure" : "success";
    case "range":
      if (expected.min >= 400) return "failure";
      return expected.max < 400 ? "success" : "mixed";
    case "anyOf": {
      const families = expected.items.map(statusFamily);
      return families.every((family) => family === families[0]) ? (families[0] ?? "mixed") : "mixed";
    }
  }
}

/**
 * With a status, the verb still means something (D-122): `succeeded with` takes a status below 400, a redirect
 * included, and `failed with` one of 400 and above. Returns the text of AM4506 when the two disagree.
 */
function verbContradiction(
  phrase: string,
  expectedKind: "succeeded" | "failed",
  written: string | number,
  expected: ParsedStatus
): string | undefined {
  const wanted: StatusFamily = expectedKind === "succeeded" ? "success" : "failure";
  const family = statusFamily(expected);
  if (family === wanted || family === "mixed") return undefined;
  const otherVerb = expectedKind === "succeeded" ? "failed" : "succeeded";
  const shown = typeof written === "string" ? `"${written}"` : String(written);
  const described = expected.kind === "class" ? `the ${expected.label} class` : expected.label;
  return `my "${phrase}" request ${expectedKind} with ${shown}: ${described} is not a ${wanted} status. Write: my "${phrase}" request ${otherVerb} with ${shown}`;
}

/**
 * Generic response-outcome `Then` steps (design §4.5), attachable once on `root` (or any node):
 * - `my {string} request succeeded`
 * - `my {string} request failed`
 * - `my {string} request succeeded with {string}` / `{int}`
 * - `my {string} request failed with {string}` / `{int}`
 *
 * A status in the step must agree with its verb (AM4506): `succeeded` takes below 400, `failed` 400 and above.
 */
export const httpOutcomeSteps: StepPack<
  "http-outcomes",
  EmptyRecord,
  ParamMap<{
    readonly env: EmptyRecord;
    readonly state: EmptyRecord;
    readonly app: EmptyRecord;
    readonly top: EmptyRecord;
    readonly params: EmptyRecord;
    readonly tables: EmptyRecord;
    readonly docs: EmptyRecord;
    readonly matchers: EmptyRecord;
    readonly facets: EmptyRecord;
    readonly own: never;
  }>,
  EmptyRecord
> =
  defineStepPack("http-outcomes", {}, ({ Then }) => {
    const evaluateOutcome = async (
      world: Record<string, unknown>,
      phrase: string,
      expectedKind: "succeeded" | "failed",
      explicitStatus?: number | string
    ): Promise<void> => {
      // The verb check reads only the step's text, so it runs before the response is looked up (D-122).
      const declaredStatus =
        explicitStatus !== undefined ? parseStatusInput(explicitStatus, `outcome for "${phrase}"`) : undefined;
      if (explicitStatus !== undefined && declaredStatus !== undefined) {
        const contradiction = verbContradiction(phrase, expectedKind, explicitStatus, declaredStatus);
        if (contradiction !== undefined) {
          throw httpStepsError("AM4506", contradiction);
        }
      }
      const stepCtx = getStepContext(world);
      if (!stepCtx) {
        throw httpStepsError("AM4507", `httpOutcomeSteps must run inside a suite-tree scenario (no internal step context on world).`);
      }
      const resolved = stepCtx.readResponseByPhrase(phrase);
      if (resolved === undefined) {
        const known = stepCtx.listResponsePhrases();
        const available = known.length > 0 ? known.map((p) => `"${p}"`).join(", ") : "none declared";
        throw httpStepsError(
          "AM4507",
          `unknown response phrase "${phrase}" on node "${stepCtx.node}". Declared response phrases: ${available}.${didYouMean(phrase, known)}`
        );
      }

      const res = resolved.value as HTTPResponse<unknown>;
      const exchange = getExchange(stepCtx.raw, phrase);
      const expectedStatus =
        declaredStatus !== undefined
          ? declaredStatus
          : expectedKind === "succeeded"
            ? (exchange?.succeeds ?? parseStatusInput("2xx"))
            : (exchange?.fails ?? parseStatusInput("4xx"));

      recordStatus(expectedStatus, res, phrase, stepCtx.assertionMode);
      if (!matchesStatus(res.status, expectedStatus)) {
        await reportCheckFailure(stepCtx, {
          phrase,
          summary: `must have status ${describeStatus(expectedStatus)}`,
          detail: `expected status ${describeStatus(expectedStatus)}, received ${formatStatus(res.status, res.statusText)}`,
          response: res,
          ...(exchange ? { exchange } : {}),
        });
      }
    };

    Then("my {string} request succeeded", async (phrase: string, world: Record<string, unknown>) => {
      await evaluateOutcome(world, phrase, "succeeded");
    });

    Then("my {string} request failed", async (phrase: string, world: Record<string, unknown>) => {
      await evaluateOutcome(world, phrase, "failed");
    });

    Then("my {string} request succeeded with {string}", async (phrase: string, status: string, world: Record<string, unknown>) => {
      await evaluateOutcome(world, phrase, "succeeded", status);
    });

    Then("my {string} request succeeded with {int}", async (phrase: string, status: number, world: Record<string, unknown>) => {
      await evaluateOutcome(world, phrase, "succeeded", status);
    });

    Then("my {string} request failed with {string}", async (phrase: string, status: string, world: Record<string, unknown>) => {
      await evaluateOutcome(world, phrase, "failed", status);
    });

    Then("my {string} request failed with {int}", async (phrase: string, status: number, world: Record<string, unknown>) => {
      await evaluateOutcome(world, phrase, "failed", status);
    });
  });
