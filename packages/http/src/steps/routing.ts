import { HTTP } from "../http";
import type { HttpSpec, HttpSpecOperation } from "../spec";
import type { HTTPMethod } from "../types";
import { didYouMean, httpStepsError } from "./errors";
import { parseStatusInput, type ParsedStatus } from "./status";

const VALID_METHODS: ReadonlySet<HTTPMethod> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "TRACE",
  "CONNECT",
]);

const CLIENT_FIXTURE_MARKER = Symbol.for("@autometa/http/client-fixture");
const WRAPS_MARKER = Symbol.for("@autometa/suite-tree/wraps");

export interface FixtureRecordLike {
  readonly name: string;
  readonly space: "app" | "top";
  readonly factory: ((...args: unknown[]) => unknown) & {
    readonly [CLIENT_FIXTURE_MARKER]?: boolean;
    readonly [WRAPS_MARKER]?: readonly ((...args: unknown[]) => unknown)[];
  };
}

export interface StepContextLike {
  readonly node: string;
  readonly chain: readonly {
    readonly own: {
      readonly parameterTypes: readonly {
        readonly name: string;
        readonly regexp: readonly RegExp[];
        readonly transformer: (...groups: string[]) => unknown;
      }[];
      readonly matchers: Readonly<Record<string, { check(actual: unknown, ...args: unknown[]): unknown }>>;
    };
    readonly fixtures?: {
      readonly app: ReadonlyMap<string, FixtureRecordLike>;
      readonly top: ReadonlyMap<string, FixtureRecordLike>;
    };
  }[];
  readonly raw: object;
  readonly assertionMode?: "hard" | "soft";
  fail?(message: string): void;
  resolveFixture?(name: string, space?: "top" | "app"): Promise<unknown>;
  docStringInfo(): { readonly content: string; readonly mediaType?: string } | undefined;
  readResponseByPhrase(phrase: string):
    | { readonly value: unknown; readonly phrase: string; readonly slotName: string; readonly owner: string; readonly isPack: boolean }
    | undefined;
  listResponsePhrases(): readonly string[];
}

export function parseRequestTarget(
  raw: string,
  stepLabel: string,
  location?: string
): { readonly method: HTTPMethod; readonly routeTemplate: string } {
  const locOpt = location ? { location } : undefined;
  const trimmed = raw.trim();
  const spaceIndex = trimmed.search(/\s+/);
  if (spaceIndex === -1) {
    throw httpStepsError(
      "AM4501",
      `'${stepLabel}': invalid request "${raw}". Expected "<METHOD> <route>", e.g. "POST /orders" or "GET /orders/{id}".`,
      locOpt
    );
  }
  const methodRaw = trimmed.slice(0, spaceIndex).toUpperCase() as HTTPMethod;
  const routeTemplate = trimmed.slice(spaceIndex).trim();
  if (!VALID_METHODS.has(methodRaw)) {
    throw httpStepsError(
      "AM4501",
      `'${stepLabel}': unsupported HTTP method "${methodRaw}" in request "${raw}". Supported methods: ${[...VALID_METHODS].join(", ")}.`,
      locOpt
    );
  }
  if (routeTemplate === "") {
    throw httpStepsError(
      "AM4501",
      `'${stepLabel}': missing route path in request "${raw}". Expected e.g. "${methodRaw} /orders".`,
      locOpt
    );
  }
  return { method: methodRaw, routeTemplate };
}

export function extractRouteVars(routeTemplate: string): string[] {
  const vars: string[] = [];
  const regex = /\{([A-Za-z0-9_.-]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(routeTemplate)) !== null) {
    const name = match[1];
    if (name && !vars.includes(name)) {
      vars.push(name);
    }
  }
  return vars;
}

export function substituteRouteVars(
  routeTemplate: string,
  values: Readonly<Record<string, unknown>>,
  stepLabel: string,
  location?: string
): string[] {
  const locOpt = location ? { location } : undefined;
  const resolvedPath = routeTemplate.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_full, name: string) => {
    const val = values[name];
    if (val === undefined || val === null) {
      throw httpStepsError(
        "AM4503",
        `'${stepLabel}': route parameter "{${name}}" in "${routeTemplate}" resolved to ${String(val)}.`,
        locOpt
      );
    }
    return encodeURIComponent(String(val));
  });
  return resolvedPath.split("/").filter((segment) => segment.length > 0);
}

export function findOperationInSpec(spec: HttpSpec, operationId: string): HttpSpecOperation | undefined {
  if (Array.isArray(spec.operations)) {
    const hit = spec.operations.find((op) => op.id === operationId);
    if (hit !== undefined) {
      return hit;
    }
  }
  if (typeof spec.operation === "function") {
    try {
      return spec.operation(operationId);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function allOperationIdsOf(specs: readonly HttpSpec[]): string[] {
  const ids = new Set<string>();
  for (const spec of specs) {
    for (const op of spec.operations ?? []) {
      ids.add(op.id);
    }
  }
  return [...ids].sort();
}

export function validateStaticOperation(
  operationId: string,
  specs: readonly HttpSpec[],
  stepLabel: string,
  location?: string
): HttpSpecOperation {
  const locOpt = location ? { location } : undefined;
  const matches: { readonly spec: HttpSpec; readonly operation: HttpSpecOperation }[] = [];
  for (const spec of specs) {
    const operation = findOperationInSpec(spec, operationId);
    if (operation !== undefined) {
      matches.push({ spec, operation });
    }
  }
  if (matches.length === 0) {
    const ids = allOperationIdsOf(specs);
    throw httpStepsError(
      "AM4320",
      `'${stepLabel}': no operation "${operationId}" in spec${specs.length === 1 ? ` "${specs[0]?.name}"` : `s [${specs.map((s) => s.name).join(", ")}]`}.${didYouMean(operationId, ids)}`,
      locOpt
    );
  }
  if (matches.length > 1) {
    throw httpStepsError(
      "AM4321",
      `'${stepLabel}': operation "${operationId}" matches multiple specs (${matches.map((m) => m.spec.name).join(", ")}). Narrow the pack with .with({ http: "<client>" }) or clients: [...].`,
      locOpt
    );
  }
  return (matches[0] as { readonly operation: HttpSpecOperation }).operation;
}

function looksLikeDerivedHttpFactory(record: FixtureRecordLike): boolean {
  if (record.factory[CLIENT_FIXTURE_MARKER] === true) {
    return true;
  }
  const wrapped = record.factory[WRAPS_MARKER];
  if (wrapped?.some((fn) => (fn as { [CLIENT_FIXTURE_MARKER]?: boolean })[CLIENT_FIXTURE_MARKER] === true)) {
    return true;
  }
  const sources = [record.factory, ...(wrapped ?? [])].map((fn) => Function.prototype.toString.call(fn));
  return sources.some(
    (source) =>
      /\bhttpClient\b|\bHTTP\.create\b/.test(source) ||
      (/\bhttp\b/.test(source) && /(\bwithSpec\b|\.with\s*\()/.test(source))
  );
}

export interface NamedClient {
  readonly name: string;
  readonly client: HTTP;
}

async function resolveFromWorld(
  world: Record<string, unknown>,
  ctx: StepContextLike | undefined,
  name: string,
  preferredSpace?: "top" | "app"
): Promise<unknown> {
  if (ctx?.resolveFixture) {
    return ctx.resolveFixture(name, preferredSpace);
  }
  if (preferredSpace === "top") {
    return world[name];
  }
  if (preferredSpace === "app") {
    const app = world["app"] as Record<string, unknown> | undefined;
    return app?.[name];
  }
  if (Object.prototype.hasOwnProperty.call(world, name)) {
    return world[name];
  }
  const app = world["app"] as Record<string, unknown> | undefined;
  return app?.[name];
}

export async function discoverCandidateClients(
  world: Record<string, unknown>,
  ctx: StepContextLike | undefined,
  options: {
    readonly explicitClient?: { readonly name: string; readonly space?: "top" | "app" };
    readonly explicitClients?: readonly string[];
    readonly stepLabel: string;
    readonly location?: string;
  }
): Promise<readonly NamedClient[]> {
  const locOpt = options.location ? { location: options.location } : undefined;

  if (options.explicitClient) {
    const { name, space } = options.explicitClient;
    const value = await resolveFromWorld(world, ctx, name, space ?? (name === "http" ? "top" : undefined));
    if (!(value instanceof HTTP)) {
      throw httpStepsError(
        "AM4501",
        `'${options.stepLabel}': expected HTTP client fixture "${name}" on node "${ctx?.node ?? "unknown"}", got ${value === undefined ? "undefined" : typeof value}.`,
        locOpt
      );
    }
    return [{ name, client: value }];
  }

  if (options.explicitClients && options.explicitClients.length > 0) {
    const resolved: NamedClient[] = [];
    for (const name of options.explicitClients) {
      const value = await resolveFromWorld(world, ctx, name, name === "http" ? "top" : undefined);
      if (!(value instanceof HTTP)) {
        throw httpStepsError(
          "AM4501",
          `'${options.stepLabel}': expected HTTP client fixture "${name}" in clients list on node "${ctx?.node ?? "unknown"}", got ${value === undefined ? "undefined" : typeof value}.`,
          locOpt
        );
      }
      resolved.push({ name, client: value });
    }
    return resolved;
  }

  const leafFixtures = ctx?.chain[ctx.chain.length - 1]?.fixtures;
  if (!leafFixtures) {
    const httpVal = world["http"];
    return httpVal instanceof HTTP ? [{ name: "http", client: httpVal }] : [];
  }

  const candidates: { readonly name: string; readonly space: "top" | "app" }[] = [];
  if (leafFixtures.top.has("http")) {
    candidates.push({ name: "http", space: "top" });
  }
  for (const [name, record] of leafFixtures.top) {
    if (name !== "http" && record.factory[CLIENT_FIXTURE_MARKER] === true) {
      candidates.push({ name, space: "top" });
    }
  }
  for (const [name, record] of leafFixtures.app) {
    if (looksLikeDerivedHttpFactory(record)) {
      candidates.push({ name, space: "app" });
    }
  }

  const resolved: NamedClient[] = [];
  for (const candidate of candidates) {
    const value = await resolveFromWorld(world, ctx, candidate.name, candidate.space);
    if (value instanceof HTTP) {
      resolved.push({ name: candidate.name, client: value });
    }
  }
  return resolved;
}

export function resolveOperationRoute(
  operationId: string,
  candidates: readonly NamedClient[],
  stepLabel: string,
  location?: string
): { readonly clientName: string; readonly client: HTTP; readonly spec: HttpSpec; readonly operation: HttpSpecOperation } {
  const locOpt = location ? { location } : undefined;
  const specBearing = candidates
    .map((entry) => ({ ...entry, spec: entry.client.getSpec() }))
    .filter((entry): entry is { readonly name: string; readonly client: HTTP; readonly spec: HttpSpec } => entry.spec !== undefined);

  const matches: { readonly clientName: string; readonly client: HTTP; readonly spec: HttpSpec; readonly operation: HttpSpecOperation }[] = [];
  for (const entry of specBearing) {
    const operation = findOperationInSpec(entry.spec, operationId);
    if (operation !== undefined) {
      matches.push({ clientName: entry.name, client: entry.client, spec: entry.spec, operation });
    }
  }

  if (matches.length === 0) {
    const specs = specBearing.map((entry) => entry.spec);
    const ids = allOperationIdsOf(specs);
    const checked =
      specBearing.length > 0
        ? specBearing.map((entry) => `${entry.name} (${entry.spec.name})`).join(", ")
        : "none (no HTTP client fixture on this node has an OpenAPI spec attached; call .withSpec(spec) or use request: 'METHOD /path')";
    throw httpStepsError(
      "AM4320",
      `'${stepLabel}': no operation "${operationId}" in attached OpenAPI specs. Checked: ${checked}.${didYouMean(operationId, ids)}`,
      locOpt
    );
  }

  if (matches.length > 1) {
    const list = matches.map((entry) => `${entry.clientName} (${entry.spec.name})`).join(", ");
    throw httpStepsError(
      "AM4321",
      `'${stepLabel}': operation "${operationId}" matches multiple OpenAPI-backed clients on this node (${list}). Disambiguate by attaching pack.with({ http: "<client>" }) or specifying clients: [...].`,
      locOpt
    );
  }

  return matches[0] as { readonly clientName: string; readonly client: HTTP; readonly spec: HttpSpec; readonly operation: HttpSpecOperation };
}

export function defaultSucceedsFromOperation(operation: HttpSpecOperation | undefined): ParsedStatus {
  if (operation?.responses && operation.responses.length > 0) {
    const twoXx = operation.responses
      .map((entry) => entry.status.trim())
      .filter((status) => /^2(?:\d{2}|xx)$/i.test(status));
    if (twoXx.length === 1 && twoXx[0]) {
      return parseStatusInput(twoXx[0]);
    }
    if (twoXx.length > 1) {
      return parseStatusInput(twoXx);
    }
  }
  return parseStatusInput("2xx");
}
