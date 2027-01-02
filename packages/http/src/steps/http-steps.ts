import { ensure, type StandardSchemaLike } from "@autometa/assertions";
import { unrecorded } from "@autometa/assertions/internal";
import {
  defineStepPack,
  docStringOf,
  need,
  readPack,
  response,
  slot,
  tableOf,
  type PackMeta,
  type ParamMap,
  type StateHandle,
  type StepPack,
} from "@autometa/suite-tree";
import { getStepContext, type InternalStepContext } from "@autometa/suite-tree/internal";
import type { Envelope } from "../envelopes/types";
import { HTTP, literalPathSymbol } from "../http";
import type { HTTPResponse } from "../http-response";
import type { HTTPMethod } from "../types";
import type { ClientNeed, EmptyRecord } from "./define-http-steps";
import { httpStepsError } from "./errors";
import { getExchange, recordExchange } from "./exchange-store";
import {
  captureMappingSite,
  collectVisibleMatchers,
  formatEnsureFailureDetail,
  maskingOfExchange,
  reportCheckFailure,
  shownAttributes,
  shownSubject,
  shownUnreadable,
} from "./format-failure";
import { maskedComparison, maskedHeaderComparison } from "./masked-comparison";
import { compileExpectedTemplate, type MarkerRuntimeContext } from "./markers";
import { assertComparable, assertPayloadComparable } from "./body-check";
import { isBytes, refuseBadFunctions, UNIQUE_FUNCTIONS, type PlaceholderFunctions } from "./functions";
import {
  EXAMPLE_ENVELOPE,
  compileExpectedAttributes,
  messageAttributes,
  payloadAsResponse,
  readMessage,
  refuseBadEnvelope,
} from "./messages";
import { readJsonPayloadFile, readPayloadFile } from "./payload-files";
import { discoverCandidateClients } from "./routing";
import { describeStatus, formatStatus, matchesStatus, parseStatusInput } from "./status";
import { recordBody, recordHeader } from "./check-record";
import { recordStatus } from "./status-record";
import { applyOverlayTable, docStringOnWorld, docStringReadingHint, extractRawTable, parseStepTable, readCheckDocString, readDocStringPayload, tableForMatchers, type DocStringPayload } from "./tables";
import { finishRequestValue, resolveTemplate, resolveTemplateString, resolveTemplateValues, uniqueOf, type StoredResponseRef, type TemplateRuntimeContext } from "./templates";
import { TECHNICAL_WITH_KEYS, refuseUnknownKeys } from "./unknown-keys";

const PACK_SYMBOL = Symbol.for("@autometa/suite-tree/pack");

const TECHNICAL_METHODS: readonly HTTPMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "QUERY",
];

/**
 * The steps that take a table or a doc string declare them (data-tables DT4), and both as optional: a step that needs one
 * and finds none fails with the HTTP steps' own AM4505, which says what the step expects.
 */
const CHECK_DATA = { table: tableOf().optional(), docString: docStringOf().optional() } as const;

const RESERVED_SAVE_NAMES = new Set(["uuid", "now", "table", "docString", "env", "response", ...UNIQUE_FUNCTIONS]);

interface RequestDraft {
  readonly baseUrl?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string | number | boolean>>;
  readonly hasBody: boolean;
  readonly body?: unknown;
  /** A request has a body or a message, never both; the message is wrapped in the pack's envelope when it is sent. */
  readonly hasMessage: boolean;
  readonly message?: unknown;
  readonly attributes?: Readonly<Record<string, string>>;
}

interface SavedResponseRecord {
  readonly response: HTTPResponse<unknown>;
  readonly phrase: string;
  readonly stepText?: string;
}

/** What `httpSteps.with(...)` takes. Options not given keep the values of the pack it is called on. */
export interface HttpStepsOptions {
  /**
   * Custom pack name shown in step diagnostics (`autometa steps` / error messages).
   *
   * Default: `http-steps:<http>` when `http` is given, else the pack's name with `:custom`.
   */
  readonly name?: string;
  /**
   * Target HTTP client fixture name on the node (e.g. `"loyaltyApi"`).
   *
   * @defaultValue "http"
   */
  readonly http?: string;
  /**
   * Force lookup in `"top"` or `"app"` fixture space when re-targeting.
   *
   * Default: the fixture of that name, wherever it is.
   */
  readonly space?: "top" | "app";
  /**
   * Folder, relative to the project root, that payload file names are read from.
   *
   * Default: the project root.
   */
  readonly payloadDir?: string;
  /**
   * Standard Schema v1 schemas referenced by `#schema Name` markers.
   *
   * Default: none.
   */
  readonly schemas?: Readonly<Record<string, StandardSchemaLike>>;
  /**
   * Table names mapped to body paths.
   *
   * Default: a name is camel-cased (`Order id` is `orderId`).
   */
  readonly fields?: Readonly<Record<string, string>>;
  /**
   * Custom ledger/error phrase for the pack's current-response slot (defaults to `"the response"`).
   *
   * Default: `"the response"`, or `"<http> response"` when `http` is given.
   */
  readonly responsePhrase?: string;
  /**
   * Functions a placeholder may call besides the built-ins (D-165): `#(legacyDate(when))`. Synchronous and pure; a name that is
   * a built-in is AM4501.
   *
   * Default: only the built-ins.
   */
  readonly functions?: PlaceholderFunctions;
  /**
   * How "the message" is delivered (D-169): `Given the message is:` sends it wrapped in this envelope, and
   * `Then the message at {string} matches:` unwraps one.
   *
   * Default: none, so the message steps fail with `AM4508`.
   */
  readonly envelope?: Envelope;
}

type EmptyParamMap = ParamMap<{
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
}>;

/**
 * What a tier 1 pack exposes to other code: `"the response"` only (K1). The request draft and the saved responses are the
 * pack's own, and stay private at runtime and in the types, so a reader of them is not depending on their shape.
 */
type TechnicalStateHandles = {
  readonly response: StateHandle<HTTPResponse<unknown>>;
};

/**
 * Tier 1 technical HTTP steps pack (`httpSteps`).
 * Expose read-only state handles (`httpSteps.state.response.get()`, `.has()`) and `.with({ http, ... })`
 * re-targeting while isolating mutable draft/response/saved state privately inside the pack (D-83, D-91).
 */
export interface TechnicalHttpStepsPack<
  N extends string = string,
  W = { readonly http: HTTP },
  Client extends string = "http",
  Space extends "app" | "top" | undefined = undefined,
> extends StepPack<N, W, EmptyParamMap, TechnicalStateHandles> {
  /** A new pack with these options laid over this one's; this pack is unchanged. */
  with<K extends string = Client, Sp extends "app" | "top" | undefined = Space>(
    options: Omit<HttpStepsOptions, "http" | "space"> & {
      readonly http?: K;
      readonly space?: Sp;
    }
  ): TechnicalHttpStepsPack<string, ClientNeed<K, Sp>, K, Sp>;
}

function emptyDraft(baseUrl?: string): RequestDraft {
  return { ...(baseUrl !== undefined ? { baseUrl } : {}), headers: {}, query: {}, hasBody: false, hasMessage: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripOptionalQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function readDocStringInfo(
  stepCtx: InternalStepContext | undefined,
  world: Record<string, unknown>
): { readonly content: string; readonly mediaType?: string } | undefined {
  return stepCtx?.docStringInfo() ?? docStringOnWorld(world);
}

/** A request body is sent as written: only a doc string tagged json, or opening with `{` or `[`, is JSON. */
function parseTechnicalDocString(
  info: { readonly content: string; readonly mediaType?: string },
  stepLabel: string
): DocStringPayload {
  return readDocStringPayload(info, stepLabel, "brackets");
}

function withReadingHint(detail: string, payload: DocStringPayload | undefined, response: HTTPResponse<unknown>, noun: string): string {
  const hint = payload === undefined ? "" : docStringReadingHint(payload, response, noun);
  return hint === "" ? detail : `${detail}\n${hint}`;
}

function parseKeyValueRows(
  rawTable: readonly (readonly string[])[],
  stepLabel: string
): readonly [string, string][] {
  const pairs: [string, string][] = [];
  for (const row of rawTable) {
    if (row.length < 2) {
      throw httpStepsError(
        "AM4505",
        `'${stepLabel}': key/value data table rows must have 2 cells (got ${row.length}).`
      );
    }
    pairs.push([row[0] ?? "", row[1] ?? ""]);
  }
  return pairs;
}

function stringifyScalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

function splitUrlAndQuery(resolvedTarget: string): {
  readonly baseUrlOverride?: string;
  readonly path: string;
  readonly routeTemplate: string;
  readonly inlineQuery: Readonly<Record<string, string | readonly string[]>>;
} {
  const inlineQuery: Record<string, string | string[]> = {};
  const appendQuery = (searchParams: URLSearchParams) => {
    for (const [key, val] of searchParams.entries()) {
      const existing = inlineQuery[key];
      if (existing === undefined) {
        inlineQuery[key] = val;
      } else if (Array.isArray(existing)) {
        existing.push(val);
      } else {
        inlineQuery[key] = [existing, val];
      }
    }
  };

  if (/^https?:\/\//i.test(resolvedTarget)) {
    const parsed = new URL(resolvedTarget);
    appendQuery(parsed.searchParams);
    return {
      baseUrlOverride: parsed.origin,
      path: parsed.pathname,
      routeTemplate: parsed.pathname || "/",
      inlineQuery,
    };
  }

  const queryIdx = resolvedTarget.indexOf("?");
  const rawPath = queryIdx === -1 ? resolvedTarget : resolvedTarget.slice(0, queryIdx);
  if (queryIdx !== -1) {
    appendQuery(new URLSearchParams(resolvedTarget.slice(queryIdx + 1)));
  }
  const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return {
    path: normalizedPath,
    routeTemplate: normalizedPath || "/",
    inlineQuery,
  };
}

function buildTechnicalHttpStepsPack<
  N extends string = "http-steps",
  W = { readonly http: HTTP },
>(options: HttpStepsOptions = {}, nameOverride?: N, implicitPhrase?: string): TechnicalHttpStepsPack<N, W> {
  const packName = (nameOverride ?? options.name ?? (options.http ? `http-steps:${options.http}` : "http-steps")) as N;
  const clientName = options.http ?? "http";
  const clientSpace = options.space;
  const responsePhrase = options.responsePhrase ?? implicitPhrase ?? (options.http ? `${options.http} response` : "the response");

  const stateDecl = {
    draft: slot<RequestDraft>(),
    response: response<HTTPResponse<unknown>>(responsePhrase),
    saved: slot<Map<string, SavedResponseRecord>>(),
  } as const;

  const innerPack = defineStepPack(
    packName,
    {
      requires: { world: need<Record<string, unknown>>() },
      state: stateDecl,
    },
    ({ Given, When, Then, state }) => {
      const readDraft = (): RequestDraft => (state.draft.has() ? state.draft.get() : emptyDraft());
      const readSaved = (): Map<string, SavedResponseRecord> =>
        state.saved.has() ? state.saved.get() : new Map<string, SavedResponseRecord>();

      const buildTemplateCtx = (
        world: Record<string, unknown>,
        stepCtx: InternalStepContext | undefined,
        stepLabel: string,
        hasTable = false,
        table?: unknown,
        hasDocString = false,
        docString?: unknown
      ): TemplateRuntimeContext => {
        const savedMap = readSaved();
        const env = (world["env"] as Readonly<Record<string, unknown>> | undefined) ?? {};
        return {
          args: {},
          hasTable,
          table,
          hasDocString,
          docString,
          env,
          ...uniqueOf(world),
          stepLabel,
          ...(options.functions !== undefined ? { functions: options.functions } : {}),
          readFile: (name, ctx) => readPayloadFile(name, { payloadDir: options.payloadDir, confine: true }, ctx),
          getResponse(key: string): StoredResponseRef | undefined {
            const saved = savedMap.get(key);
            if (saved !== undefined) {
              return {
                response: saved.response,
                phrase: saved.phrase,
                ...(saved.stepText ? { stepText: saved.stepText } : {}),
              };
            }
            if (key === "response" && state.response.has()) {
              const res = state.response.get();
              const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
              return {
                response: res,
                phrase: responsePhrase,
                ...(exchange?.stepText ? { stepText: exchange.stepText } : {}),
              };
            }
            return undefined;
          },
        };
      };

      Given("the base url is {string}", (rawBaseUrl: string, world: Record<string, unknown>) => {
        const stepLabel = "the base url is {string}";
        const stepCtx = getStepContext(world);
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const resolved = resolveTemplateString(rawBaseUrl, templateCtx);
        if (typeof resolved !== "string" || resolved.trim() === "") {
          throw httpStepsError(
            "AM4501",
            `'${stepLabel}': base url resolved to an empty value.`
          );
        }
        const current = readDraft();
        state.draft.set({ ...current, baseUrl: resolved.trim() });
      });

      Given("the header {string} is {string}", (headerName: string, rawValue: string, world: Record<string, unknown>) => {
        const stepLabel = "the header {string} is {string}";
        const stepCtx = getStepContext(world);
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const resolved = resolveTemplateString(rawValue, templateCtx);
        const current = readDraft();
        state.draft.set({
          ...current,
          headers: { ...current.headers, [headerName]: stringifyScalar(resolved) },
        });
      });

      Given("the headers are:", { table: tableOf().optional() }, (world: Record<string, unknown>) => {
        const stepLabel = "the headers are:";
        const rawTable = extractRawTable(world["table"]);
        if (!rawTable) {
          throw httpStepsError("AM4505", `'${stepLabel}' requires a two-column header table.`);
        }
        const pairs = parseKeyValueRows(rawTable, stepLabel);
        const stepCtx = getStepContext(world);
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const current = readDraft();
        const nextHeaders: Record<string, string> = { ...current.headers };
        for (const [k, rawV] of pairs) {
          nextHeaders[k] = stringifyScalar(resolveTemplateString(rawV, templateCtx));
        }
        state.draft.set({ ...current, headers: nextHeaders });
      });

      Given("the query parameter {string} is {string}", (paramName: string, rawValue: string, world: Record<string, unknown>) => {
        const stepLabel = "the query parameter {string} is {string}";
        const stepCtx = getStepContext(world);
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const resolved = resolveTemplateString(rawValue, templateCtx);
        const normalized =
          typeof resolved === "string" || typeof resolved === "number" || typeof resolved === "boolean"
            ? resolved
            : stringifyScalar(resolved);
        const current = readDraft();
        state.draft.set({
          ...current,
          query: { ...current.query, [paramName]: normalized },
        });
      });

      Given("the query parameters are:", { table: tableOf().optional() }, (world: Record<string, unknown>) => {
        const stepLabel = "the query parameters are:";
        const rawTable = extractRawTable(world["table"]);
        if (!rawTable) {
          throw httpStepsError("AM4505", `'${stepLabel}' requires a two-column query parameter table.`);
        }
        const pairs = parseKeyValueRows(rawTable, stepLabel);
        const stepCtx = getStepContext(world);
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const current = readDraft();
        const nextQuery: Record<string, string | number | boolean> = { ...current.query };
        for (const [k, rawV] of pairs) {
          const resolved = resolveTemplateString(rawV, templateCtx);
          nextQuery[k] =
            typeof resolved === "string" || typeof resolved === "number" || typeof resolved === "boolean"
              ? resolved
              : stringifyScalar(resolved);
        }
        state.draft.set({ ...current, query: nextQuery });
      });

      const needEnvelope = (stepLabel: string): Envelope => {
        if (options.envelope === undefined) {
          throw httpStepsError(
            "AM4508",
            `'${stepLabel}': this step needs an envelope, and the pack "${packName}" has none. Give it one where it is attached, ` +
              `such as use: [httpSteps.with({ envelope: ${EXAMPLE_ENVELOPE} })].`
          );
        }
        return options.envelope;
      };

      const refuseBoth = (stepLabel: string, has: "body" | "message"): never => {
        throw httpStepsError(
          "AM4505",
          `'${stepLabel}': the next request has a ${has === "body" ? "body" : "message"} already, and it takes a request body or a message, not both. ` +
            "A message is wrapped in the pack's envelope; a request body is sent as written."
        );
      };

      const setBody = (stepLabel: string, hasBody: boolean, body: unknown): void => {
        const current = readDraft();
        if (current.hasMessage || current.attributes !== undefined) {
          refuseBoth(stepLabel, "message");
        }
        state.draft.set({ ...current, hasBody, body });
      };

      const setMessage = (stepLabel: string, change: Pick<RequestDraft, "message" | "attributes">, hasMessage: boolean): void => {
        const current = readDraft();
        if (current.hasBody) {
          refuseBoth(stepLabel, "body");
        }
        state.draft.set({ ...current, ...change, hasMessage: current.hasMessage || hasMessage });
      };

      /** A doc string as a request carries it: `#null` and `#notpresent` are read in JSON; text is sent as written. */
      const readRequestDocString = (stepLabel: string, world: Record<string, unknown>): unknown => {
        const stepCtx = getStepContext(world);
        const docInfo = readDocStringInfo(stepCtx, world);
        if (docInfo === undefined) {
          const wanted = stepLabel === "the message is:" ? "message payload" : "request body";
          throw httpStepsError("AM4505", `'${stepLabel}' requires a docString ${wanted}.`);
        }
        const payload = parseTechnicalDocString(docInfo, stepLabel);
        const parsed = payload.value;
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel, false, undefined, true, parsed);
        return payload.readAs === "json"
          ? finishRequestValue(resolveTemplate(parsed, templateCtx))
          : resolveTemplateValues(parsed, templateCtx);
      };

      const readRequestFile = (stepLabel: string, filePath: string, world: Record<string, unknown>): unknown => {
        const trimmed = filePath.trim();
        if (trimmed === "") {
          throw httpStepsError("AM4505", `'${stepLabel}': file path cannot be empty.`);
        }
        const templateCtx = buildTemplateCtx(world, getStepContext(world), stepLabel);
        return readJsonPayloadFile(trimmed, { payloadDir: options.payloadDir }, templateCtx);
      };

      const readOverlaidFile = (stepLabel: string, filePath: string, world: Record<string, unknown>): unknown => {
        const rawTable = extractRawTable(world["table"]);
        if (!rawTable) {
          throw httpStepsError("AM4505", `'${stepLabel}' requires a two-column table of paths and values.`);
        }
        // The file's placeholders and markers are resolved first; the rows are applied to what is left, in order.
        const file = readRequestFile(stepLabel, filePath, world);
        return applyOverlayTable(file, rawTable, buildTemplateCtx(world, getStepContext(world), stepLabel));
      };

      Given("the request body is:", { docString: docStringOf().optional() }, (world: Record<string, unknown>) => {
        const stepLabel = "the request body is:";
        const body = readRequestDocString(stepLabel, world);
        setBody(stepLabel, body !== undefined, body);
      });

      Given("the request body is the file {string}", (filePath: string, world: Record<string, unknown>) => {
        const stepLabel = "the request body is the file {string}";
        const body = readRequestFile(stepLabel, filePath, world);
        setBody(stepLabel, body !== undefined, body);
      });

      Given("the request body is the file {string} with:", { table: tableOf() }, (filePath: string, world: Record<string, unknown>) => {
        const stepLabel = "the request body is the file {string} with:";
        setBody(stepLabel, true, readOverlaidFile(stepLabel, filePath, world));
      });

      // The message steps are registered whether or not the pack has an envelope, so that without one they say what to add.
      Given("the message is:", { docString: docStringOf().optional() }, (world: Record<string, unknown>) => {
        const stepLabel = "the message is:";
        needEnvelope(stepLabel);
        setMessage(stepLabel, { message: readRequestDocString(stepLabel, world) }, true);
      });

      Given("the message is the file {string}", (filePath: string, world: Record<string, unknown>) => {
        const stepLabel = "the message is the file {string}";
        needEnvelope(stepLabel);
        setMessage(stepLabel, { message: readRequestFile(stepLabel, filePath, world) }, true);
      });

      Given("the message is the file {string} with:", { table: tableOf() }, (filePath: string, world: Record<string, unknown>) => {
        const stepLabel = "the message is the file {string} with:";
        needEnvelope(stepLabel);
        setMessage(stepLabel, { message: readOverlaidFile(stepLabel, filePath, world) }, true);
      });

      Given("the message attributes are:", { table: tableOf().optional() }, (world: Record<string, unknown>) => {
        const stepLabel = "the message attributes are:";
        needEnvelope(stepLabel);
        const rawTable = extractRawTable(world["table"]);
        if (!rawTable) {
          throw httpStepsError("AM4505", `'${stepLabel}' requires a two-column table of names and values.`);
        }
        const templateCtx = buildTemplateCtx(world, getStepContext(world), stepLabel);
        const given = Object.fromEntries(
          parseKeyValueRows(rawTable, stepLabel).map(([name, value]) => [name, resolveTemplate(value, templateCtx)])
        );
        setMessage(stepLabel, { attributes: { ...readDraft().attributes, ...messageAttributes(given, stepLabel) } }, false);
      });

      const executeVerb = async (
        method: HTTPMethod,
        rawRoute: string,
        world: Record<string, unknown>,
        stepLabel = `I ${method} ${rawRoute}`
      ): Promise<void> => {
        const stepCtx = getStepContext(world);
        const draft = readDraft();
        let res: HTTPResponse<unknown>;
        const startedAt = performance.now();

        try {
          const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
          const unquoted = stripOptionalQuotes(rawRoute);
          const resolvedRouteRaw = resolveTemplateString(unquoted, templateCtx);
          if (typeof resolvedRouteRaw !== "string" || resolvedRouteRaw.trim() === "") {
            throw httpStepsError(
              "AM4501",
              `'${stepLabel}': request target resolved to "${String(resolvedRouteRaw)}".`
            );
          }
          const { baseUrlOverride, path, routeTemplate, inlineQuery } = splitUrlAndQuery(resolvedRouteRaw.trim());

          const candidates = await discoverCandidateClients(world, stepCtx, {
            explicitClient: { name: clientName, ...(clientSpace ? { space: clientSpace } : {}) },
            stepLabel,
          });
          let derived: HTTP = (candidates[0] as { readonly client: HTTP }).client;
          const effectiveBaseUrl = baseUrlOverride ?? draft.baseUrl;
          if (effectiveBaseUrl !== undefined) {
            derived = derived.with({ baseUrl: effectiveBaseUrl });
          }
          derived = derived[literalPathSymbol](path, { replaceRoute: baseUrlOverride !== undefined });
          derived = derived.template(routeTemplate);

          const combinedQuery: Record<string, string | number | boolean | readonly string[]> = {
            ...inlineQuery,
            ...draft.query,
          };
          if (Object.keys(combinedQuery).length > 0) {
            derived = derived.params(combinedQuery);
          }
          if (draft.hasBody) {
            // Text and bytes are sent as they are (D-165): a base64 string, or a gzipped body, is not JSON.
            derived = typeof draft.body === "string" || isBytes(draft.body) ? derived.raw(draft.body) : derived.data(draft.body);
          }
          if (draft.hasMessage) {
            derived = derived.message(needEnvelope(stepLabel), {
              payload: draft.message,
              ...(draft.attributes !== undefined ? { attributes: draft.attributes } : {}),
            });
          } else if (draft.attributes !== undefined) {
            throw httpStepsError(
              "AM4505",
              `'${stepLabel}': message attributes are set and there is no message to send them with. Add "the message is:" or "the message is the file {string}".`
            );
          }
          // After the message, so that a header the feature sets wins over the envelope's.
          if (Object.keys(draft.headers).length > 0) {
            derived = derived.headers(draft.headers);
          }

          res = await derived.throwOnServerError(false).fetchWith(method);
        } finally {
          // Karate semantics: `baseUrl` persists across requests; headers/query/body reset after each call.
          state.draft.set(emptyDraft(draft.baseUrl));
        }

        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        state.response.set(res);

        const stepInfo = world["step"] as { readonly text?: string } | undefined;
        const stepText = stepInfo?.text && stepInfo.text.trim() !== "" ? stepInfo.text : stepLabel;
        if (stepCtx) {
          recordExchange(stepCtx.raw, {
            response: res,
            phrase: responsePhrase,
            stepText,
            mappingName: packName,
            requestTarget: `${method} ${stripOptionalQuotes(rawRoute)}`,
            durationMs,
            succeeds: parseStatusInput("2xx"),
            fails: parseStatusInput("4xx"),
          });
        }
      };

      for (const method of TECHNICAL_METHODS) {
        When(`I ${method} {word}`, async (route: string, world: Record<string, unknown>) => {
          await executeVerb(method, route, world);
        });
      }

      When("I save the response as {string}", (aliasRaw: string, world: Record<string, unknown>) => {
        const alias = aliasRaw.trim();
        if (alias === "" || RESERVED_SAVE_NAMES.has(alias)) {
          throw httpStepsError(
            "AM4502",
            `'I save the response as {string}': invalid slot alias "${aliasRaw}". Reserved names (${[...RESERVED_SAVE_NAMES].join(", ")}) and empty names cannot be used.`
          );
        }
        const current = state.response.get();
        const stepCtx = getStepContext(world);
        const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
        const nextSaved = new Map(readSaved());
        nextSaved.set(alias, {
          response: current,
          phrase: alias,
          ...(exchange?.stepText ? { stepText: exchange.stepText } : {}),
        });
        state.saved.set(nextSaved);
      });

      const assertStatus = async (expectedInput: number | string, world: Record<string, unknown>, stepLabel: string): Promise<void> => {
        const res = state.response.get();
        const expectedStatus = parseStatusInput(expectedInput, `'${stepLabel}'`);
        recordStatus(expectedStatus, res, responsePhrase, getStepContext(world)?.assertionMode);
        if (!matchesStatus(res.status, expectedStatus)) {
          const stepCtx = getStepContext(world);
          const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
          await reportCheckFailure(stepCtx, {
            phrase: responsePhrase,
            summary: `must have status ${describeStatus(expectedStatus)}`,
            detail: `expected status ${describeStatus(expectedStatus)}, received ${formatStatus(res.status, res.statusText)}`,
            response: res,
            ...(exchange ? { exchange } : {}),
          });
        }
      };

      // A request made as setup, in one line: it is sent as `When I <method>` sends it, and must then be answered with a 2xx.
      for (const method of TECHNICAL_METHODS) {
        Given(`${method} {word} succeeded`, async (route: string, world: Record<string, unknown>) => {
          const stepLabel = `${method} ${route} succeeded`;
          await executeVerb(method, route, world, stepLabel);
          await assertStatus("2xx", world, stepLabel);
        });
      }

      Then("the status is {int}", async (status: number, world: Record<string, unknown>) => {
        await assertStatus(status, world, "the status is {int}");
      });

      Then("the status is {string}", async (status: string, world: Record<string, unknown>) => {
        await assertStatus(status, world, "the status is {string}");
      });

      /** Where a check of a message finds it: the value at a path of the response body, or the whole response. */
      interface MessageSource {
        readonly envelope: Envelope;
        readonly at?: string;
      }

      const reportUnreadable = async (world: Record<string, unknown>, source: MessageSource, detail: string): Promise<void> => {
        const stepCtx = getStepContext(world);
        const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
        const res = state.response.get();
        await reportCheckFailure(stepCtx, {
          phrase: responsePhrase,
          summary: `${nameMessage(source.at)} could not be read`,
          detail: shownUnreadable(res, source, maskingOfExchange(res, exchange), detail),
          response: res,
          ...(exchange ? { exchange } : {}),
        });
      };

      const nameMessage = (at: string | undefined): string => (at === undefined ? "response message" : `message at "${at}"`);

      const assertResponsePayload = async (
        mode: "matches" | "contains",
        world: Record<string, unknown>,
        stepLabel: string,
        source?: MessageSource
      ): Promise<void> => {
        const res = state.response.get();
        const stepCtx = getStepContext(world);
        const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
        const docInfo = readDocStringInfo(stepCtx, world);
        const rawTable = extractRawTable(world["table"]);

        if (docInfo !== undefined && rawTable !== undefined) {
          throw httpStepsError("AM4505", `'${stepLabel}' received both a docString and a data table; pass only one.`);
        }
        if (docInfo === undefined && rawTable === undefined) {
          throw httpStepsError("AM4505", `'${stepLabel}' expects either a docString payload or a key/value data table.`);
        }

        // What the step compares with: the response, or the payload of the message in it.
        let subject = res;
        if (source !== undefined) {
          const read = readMessage(source.envelope, res, source.at);
          if (!read.ok) {
            await reportUnreadable(world, source, read.detail);
            return;
          }
          subject = payloadAsResponse(read.message);
        }

        let expectedTemplate: unknown;
        let docStringRead: DocStringPayload | undefined;
        if (docInfo !== undefined) {
          docStringRead = readCheckDocString(docInfo, stepLabel, subject);
          expectedTemplate = docStringRead.value;
        } else {
          const parameterTypes = stepCtx?.chain.flatMap((node) => node.own.parameterTypes) ?? [];
          // A check compares with `#null` and `#notpresent` as matchers: the cells go to them as the words they were written as.
          expectedTemplate = tableForMatchers(
            await parseStepTable(rawTable as readonly (readonly string[])[], {
              stepLabel,
              ...(options.fields ? { fields: options.fields } : {}),
              parameterTypes,
              world,
            })
          );
        }

        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const markerCtx: MarkerRuntimeContext = {
          ...(options.schemas ? { schemas: options.schemas } : {}),
          nodeMatchers: collectVisibleMatchers(stepCtx),
          stepLabel,
        };
        const expectedCompiled = compileExpectedTemplate(expectedTemplate, mode, templateCtx, markerCtx);

        const asText = mode === "contains" && typeof subject.data === "string" && typeof expectedCompiled === "string";
        const masking = maskingOfExchange(res, exchange);
        const compared = () => ({
          matcher: asText ? ("toContain" as const) : ("toEqual" as const),
          actual: subject.data,
          shown: shownSubject(res, source, masking),
          expected: expectedCompiled,
          step: mode,
        });
        const recorded = {
          label: `${source === undefined ? "body" : nameMessage(source.at)} of ${responsePhrase}`,
          mode: stepCtx?.assertionMode,
          comparison: compared,
          masking,
          contains: mode === "contains",
        };
        try {
          if (source === undefined) {
            assertComparable(res, expectedTemplate);
          } else {
            assertPayloadComparable(subject.data, expectedTemplate);
          }
          // The record is written here and not by the matcher: the body may hold fields a mask hides.
          unrecorded(() => {
            if (asText) {
              ensure(subject.data as string).toContain(expectedCompiled as string);
            } else {
              ensure(subject.data).toEqual(expectedCompiled);
            }
          });
          recordBody(recorded);
        } catch (error) {
          const what = source === undefined ? "body" : nameMessage(source.at);
          const detail = withReadingHint(
            formatEnsureFailureDetail(maskedComparison(error, compared, masking)),
            docStringRead,
            subject,
            source === undefined ? "response body" : "message payload"
          );
          recordBody({ ...recorded, failure: detail });
          await reportCheckFailure(stepCtx, {
            phrase: responsePhrase,
            summary: mode === "matches" ? `${what} must match expected payload` : `${what} must contain expected values`,
            detail,
            response: res,
            ...(exchange ? { exchange } : {}),
            ...(source !== undefined ? { messageAt: source } : {}),
          });
        }
      };

      /** The path a step names, with its placeholders filled in. */
      const readPath = (rawPath: string, world: Record<string, unknown>, stepLabel: string): string =>
        stringifyScalar(resolveTemplateString(rawPath, buildTemplateCtx(world, getStepContext(world), stepLabel)));

      for (const mode of ["matches", "contains"] as const) {
        Then(`the response ${mode}:`, CHECK_DATA, async (world: Record<string, unknown>) => {
          await assertResponsePayload(mode, world, `the response ${mode}:`);
        });

        Then(`the response message ${mode}:`, CHECK_DATA, async (world: Record<string, unknown>) => {
          const stepLabel = `the response message ${mode}:`;
          await assertResponsePayload(mode, world, stepLabel, { envelope: needEnvelope(stepLabel) });
        });

        Then(`the message at {string} ${mode}:`, CHECK_DATA, async (rawPath: string, world: Record<string, unknown>) => {
          const stepLabel = `the message at {string} ${mode}:`;
          const envelope = needEnvelope(stepLabel);
          await assertResponsePayload(mode, world, stepLabel, { envelope, at: readPath(rawPath, world, stepLabel) });
        });
      }

      Then("the message attributes at {string} contain:", { table: tableOf().optional() }, async (rawPath: string, world: Record<string, unknown>) => {
        const stepLabel = "the message attributes at {string} contain:";
        const envelope = needEnvelope(stepLabel);
        const rawTable = extractRawTable(world["table"]);
        if (!rawTable) {
          throw httpStepsError("AM4505", `'${stepLabel}' requires a two-column table of names and values.`);
        }
        const at = readPath(rawPath, world, stepLabel);
        const res = state.response.get();
        const read = readMessage(envelope, res, at);
        if (!read.ok) {
          await reportUnreadable(world, { envelope, at }, read.detail);
          return;
        }
        const stepCtx = getStepContext(world);
        const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
        const expected = compileExpectedAttributes(parseKeyValueRows(rawTable, stepLabel), buildTemplateCtx(world, stepCtx, stepLabel), {
          ...(options.schemas ? { schemas: options.schemas } : {}),
          nodeMatchers: collectVisibleMatchers(stepCtx),
          stepLabel,
        });
        const attributes = read.message.attributes ?? {};
        const masking = maskingOfExchange(res, exchange);
        const compared = () => ({
          matcher: "toEqual" as const,
          actual: attributes,
          shown: shownAttributes(res, { envelope, at }, masking) ?? attributes,
          expected,
          step: "contains" as const,
        });
        const recorded = {
          label: `message attributes at "${at}" of ${responsePhrase}`,
          mode: stepCtx?.assertionMode,
          comparison: compared,
          masking,
          contains: true,
        };
        try {
          unrecorded(() => ensure(attributes).toEqual(expected));
          recordBody(recorded);
        } catch (error) {
          const detail = formatEnsureFailureDetail(maskedComparison(error, compared, masking));
          recordBody({ ...recorded, failure: detail });
          await reportCheckFailure(stepCtx, {
            phrase: responsePhrase,
            summary: `message attributes at "${at}" must contain expected values`,
            detail,
            response: res,
            ...(exchange ? { exchange } : {}),
            messageAt: { envelope, at },
          });
        }
      });

      Then("the response header {string} is {string}", async (headerName: string, rawExpected: string, world: Record<string, unknown>) => {
        const stepLabel = "the response header {string} is {string}";
        const res = state.response.get();
        const stepCtx = getStepContext(world);
        const exchange = stepCtx ? getExchange(stepCtx.raw, responsePhrase) : undefined;
        const lower = headerName.trim().toLowerCase();
        const headerEntry = Object.entries(res.headers).find(([k]) => k.toLowerCase() === lower);
        const actualRecord = headerEntry !== undefined ? { [lower]: headerEntry[1] } : {};
        const templateCtx = buildTemplateCtx(world, stepCtx, stepLabel);
        const markerCtx: MarkerRuntimeContext = {
          ...(options.schemas ? { schemas: options.schemas } : {}),
          nodeMatchers: collectVisibleMatchers(stepCtx),
          stepLabel,
        };
        const expectedCompiled = compileExpectedTemplate(rawExpected, "matches", templateCtx, markerCtx);

        const masking = maskingOfExchange(res, exchange);
        const recorded = {
          label: `header "${lower}" of ${responsePhrase}`,
          mode: stepCtx?.assertionMode,
          name: lower,
          actual: headerEntry?.[1],
          expected: expectedCompiled,
          masking,
        };
        try {
          unrecorded(() => ensure(actualRecord).toEqual({ [lower]: expectedCompiled }));
          recordHeader(recorded);
        } catch (error) {
          const detail = formatEnsureFailureDetail(
            maskedHeaderComparison(error, lower, headerEntry?.[1], expectedCompiled, masking, (value) =>
              value === undefined ? {} : { [lower]: value }
            )
          );
          recordHeader({ ...recorded, failure: detail });
          await reportCheckFailure(stepCtx, {
            phrase: responsePhrase,
            summary: `header "${headerName}" mismatch`,
            detail,
            response: res,
            ...(exchange ? { exchange } : {}),
          });
        }
      });
    }
  );

  const meta = readPack(innerPack) as PackMeta;
  const wrapper: Record<string | symbol, unknown> = {
    kind: "stepPack",
    name: packName,
    state: innerPack.state,
    with(nextOptions: HttpStepsOptions) {
      const location = captureMappingSite()?.location;
      if (!isRecord(nextOptions)) {
        throw httpStepsError(
          "AM4501",
          `${packName}.with(...) expects an options object such as { http: "backOffice" } or { payloadDir: "..." }.`
        );
      }
      refuseUnknownKeys(nextOptions, {
        label: `${packName}.with(...)`,
        where: "the options",
        takes: "The options take",
        known: TECHNICAL_WITH_KEYS,
        ...(location !== undefined ? { location } : {}),
      });
      if (nextOptions.envelope !== undefined) {
        refuseBadEnvelope(nextOptions.envelope, {
          label: `${packName}.with(...)`,
          ...(location !== undefined ? { location } : {}),
        });
      }
      if (nextOptions.functions !== undefined) {
        refuseBadFunctions(nextOptions.functions, {
          label: `${packName}.with(...)`,
          ...(location !== undefined ? { location } : {}),
        });
      }
      const merged: HttpStepsOptions = {
        ...options,
        ...nextOptions,
        name:
          typeof nextOptions.name === "string" && nextOptions.name.trim() !== ""
            ? nextOptions.name.trim()
            : nextOptions.http
              ? `http-steps:${nextOptions.http}`
              : `${packName}:custom`,
      };
      if (options.responsePhrase === undefined && nextOptions.responsePhrase === undefined && !nextOptions.http) {
        return buildTechnicalHttpStepsPack(merged, undefined, `${merged.name} response`);
      }
      return buildTechnicalHttpStepsPack(merged);
    },
  };

  Object.defineProperty(wrapper, PACK_SYMBOL, { value: meta, enumerable: false });
  return Object.freeze(wrapper) as unknown as TechnicalHttpStepsPack<N, W>;
}

/**
 * Tier 1 Karate-style technical HTTP step pack (`When I POST /orders`, `Then the status is 201`,
 * `Then the response matches:`, `And I save the response as "placed"`).
 *
 * Keeps all draft state and its scoped `"the response"` slot private to the pack (D-83, D-91),
 * routes through the node's `http` fixture, and can be re-targeted via `.with({ http, payloadDir, schemas, fields })`.
 */
export const httpSteps: TechnicalHttpStepsPack<"http-steps", { readonly http: HTTP }> = buildTechnicalHttpStepsPack();
