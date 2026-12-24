/*
 * THROWAWAY spike. Matching one message the suite sent or read to a channel, an operation and a message of an
 * AsyncAPI model, and checking its payload, at the moment it is recorded (as the HTTP client matches an exchange to
 * an OpenAPI operation when it records it). The record then needs no payload: only the verdict, by name.
 */
import AjvModule, { type ErrorObject, type ValidateFunction } from "ajv";

import type { Action, AsyncApiModel, ModelChannel, ModelMessage, ModelOperation } from "./model";

/** What an adapter knows about a message when the suite sends it, or takes it from a consumer. */
export interface MessageEvent {
  /** From the suite's side: `sent` by the suite, `received` by the suite. */
  readonly direction: "sent" | "received";
  /** `kafka`, `amqp`, `mqtt`, `googlepubsub`, `http`. */
  readonly protocol: string;
  /** The topic, subject or routing key; a push endpoint's path for `http`. */
  readonly destination?: string;
  /** AMQP's three names: a publish names an exchange and routing key, a delivery says both and the queue it came from. */
  readonly amqp?: { readonly exchange?: string; readonly routingKey?: string; readonly queue?: string };
  readonly headers?: Readonly<Record<string, unknown>>;
  readonly payload: unknown;
  /** Tagged by the step or adapter: a channel id, for a channel with no address. */
  readonly channel?: string;
  /** Tagged: a message id or name. */
  readonly message?: string;
  /** The operation this message replies to, when the recorder found its correlation id among the scenario's sends. */
  readonly inReplyTo?: string;
}

/** A payload or header problem, by name only: a JSON pointer and a keyword, never a value. */
export interface PayloadIssue {
  readonly path: string;
  readonly keyword: string;
  /** For `required`: the property that is missing (a name, from the schema). */
  readonly property?: string;
}

export type PayloadCheck =
  | { readonly checked: true; readonly valid: boolean; readonly issues: readonly PayloadIssue[] }
  | { readonly checked: false; readonly reason: "no-schema" | "schema-format" | "no-message" };

export type MatchKind =
  | "tagged"
  | "matched"
  | "undeclared-channel"
  | "undeclared-direction"
  | "undeclared-message"
  | "unidentified-message";

export interface MessageMatch {
  readonly match: MatchKind;
  readonly channelId?: string;
  /** The channel's address template, never the concrete destination. */
  readonly address?: string | null;
  /** The operations credited: more than one only when the wire cannot tell them apart (`ambiguous.operations`). */
  readonly operationIds?: readonly string[];
  /** True when the operation was credited as the reply of a request/reply operation (3.x `reply`). */
  readonly reply?: boolean;
  readonly messageId?: string;
  /** Why a choice was a tie-break; each list names the candidates. */
  readonly ambiguous?: { readonly channels?: readonly string[]; readonly operations?: readonly string[]; readonly messages?: readonly string[] };
  /** The application's action the message exercised (send or receive), from the perspective the spec is read in. */
  readonly action?: Action;
  readonly payload: PayloadCheck;
  /** Whether the correlation id the message declares was there. Never its value. */
  readonly correlationId?: { readonly location: string; readonly present: boolean };
  /** For `undeclared-channel` only: channels the destination cannot be matched against because they have no address. */
  readonly addressless?: readonly string[];
}

export interface MatchOptions {
  /**
   * `application` (default): the document describes the system under test and the suite is its peer, so a message the
   * suite sends exercises the application's `receive`. `client`: the document describes the suite's own side.
   */
  readonly perspective?: "application" | "client";
}

const Ajv = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;

// ---- channels -------------------------------------------------------------------------------------------------

interface CompiledAddress {
  readonly pattern: RegExp;
  readonly parameters: number;
  readonly literal: number;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `cafe.{cafeId}.orders.placed` as a pattern. A parameter matches one or more characters and never one of the
 * separators the template itself uses (`.`, `/`, `:`), so `{cafeId}` cannot swallow `17.orders`. A parameter with an
 * `enum` matches only those values. AsyncAPI does not say what a parameter may match; this is the spike's rule.
 */
export function compileAddress(address: string, enums: ReadonlyMap<string, readonly string[]> = new Map()): CompiledAddress {
  const separators = [...new Set(address.replace(/\{[^}]*\}/g, "").match(/[./:]/g) ?? [])];
  const free = separators.length === 0 ? ".+" : `[^${separators.map((s) => (s === "/" ? "\\/" : `\\${s}`)).join("")}]+`;
  let parameters = 0;
  let literal = 0;
  let source = "";
  let rest = address;
  for (;;) {
    const open = rest.indexOf("{");
    const close = open < 0 ? -1 : rest.indexOf("}", open);
    if (open < 0 || close < 0) {
      source += escape(rest);
      literal += rest.length;
      break;
    }
    const text = rest.slice(0, open);
    source += escape(text);
    literal += text.length;
    const name = rest.slice(open + 1, close);
    const values = enums.get(name);
    source += values && values.length > 0 ? `(?:${values.map(escape).join("|")})` : free;
    parameters += 1;
    rest = rest.slice(close + 1);
  }
  return { pattern: new RegExp(`^${source}$`), parameters, literal };
}

/** What a channel is matched against for the event's protocol: its address, unless a binding names the destination. */
function destinationsFor(channel: ModelChannel, event: MessageEvent): { readonly against: string | undefined; readonly template: string | null } | undefined {
  const binding = channel.bindings[event.protocol];
  if (event.protocol === "kafka" && binding && typeof binding.topic === "string") {
    return { against: event.destination, template: binding.topic };
  }
  if (event.protocol === "amqp") {
    const is = binding?.is === "queue" ? "queue" : "routingKey";
    const exchange = binding && typeof (binding.exchange as { name?: unknown } | undefined)?.name === "string" ? (binding.exchange as { name: string }).name : undefined;
    const queue = binding && typeof (binding.queue as { name?: unknown } | undefined)?.name === "string" ? (binding.queue as { name: string }).name : undefined;
    if (is === "queue") return { against: event.amqp?.queue, template: queue ?? channel.address };
    // A routing-key channel on a named exchange is only that exchange's: the same key on another exchange is not it.
    if (exchange !== undefined && event.amqp?.exchange !== undefined && event.amqp.exchange !== exchange) return undefined;
    return { against: event.amqp?.routingKey ?? event.destination, template: channel.address };
  }
  return { against: event.destination, template: channel.address };
}

interface ChannelCandidate {
  readonly channel: ModelChannel;
  readonly parameters: number;
  readonly literal: number;
}

function onProtocol(model: AsyncApiModel, channel: ModelChannel, protocol: string): boolean {
  if (channel.protocols.length > 0) return channel.protocols.includes(protocol);
  // A channel on no named server is on every server; with no servers at all, on any protocol.
  return model.protocols.length === 0 || model.protocols.includes(protocol);
}

/** Compiled once per matcher: compiling on every match cost 7.7 ms a message against 1,000 channels (AF7). */
const compiledCache = new WeakMap<ModelChannel, Map<string, CompiledAddress>>();
function compiledFor(channel: ModelChannel, template: string): CompiledAddress {
  const byTemplate = compiledCache.get(channel) ?? new Map<string, CompiledAddress>();
  compiledCache.set(channel, byTemplate);
  let compiled = byTemplate.get(template);
  if (!compiled) {
    const enums = new Map(channel.parameters.flatMap((parameter) => (parameter.enum ? [[parameter.name, parameter.enum] as const] : [])));
    compiled = compileAddress(template, enums);
    byTemplate.set(template, compiled);
  }
  return compiled;
}

/*
 * An index, so a match does not test every channel (AF7): per protocol, templates are grouped by the separators they
 * use, and each group is a token trie in which a whole-token parameter (`{cafeId}`) is a wildcard branch. A template
 * with a parameter inside a token (`orders-{id}`), an AMQP queue channel, or a binding's own name goes to a short
 * list tested one by one. Every candidate is still checked by its compiled pattern, so the index only narrows.
 */
interface TrieNode {
  readonly literal: Map<string, TrieNode>;
  wildcard?: TrieNode;
  readonly channels: ModelChannel[];
}
const node = (): TrieNode => ({ literal: new Map(), channels: [] });

interface ProtocolIndex {
  readonly groups: { readonly split: RegExp; readonly root: TrieNode }[];
  readonly linear: ModelChannel[];
  readonly addressless: ModelChannel[];
}

const indexCache = new WeakMap<AsyncApiModel, Map<string, ProtocolIndex>>();

function indexFor(model: AsyncApiModel, protocol: string): ProtocolIndex {
  const byProtocol = indexCache.get(model) ?? new Map<string, ProtocolIndex>();
  indexCache.set(model, byProtocol);
  const cached = byProtocol.get(protocol);
  if (cached) return cached;
  const groups = new Map<string, { split: RegExp; root: TrieNode }>();
  const linear: ModelChannel[] = [];
  const addressless: ModelChannel[] = [];
  for (const channel of model.channels) {
    if (!onProtocol(model, channel, protocol)) continue;
    const binding = channel.bindings[protocol];
    const named = (protocol === "kafka" && typeof binding?.topic === "string") || (protocol === "amqp" && binding?.is === "queue");
    if (named) { linear.push(channel); continue; }
    if (channel.address === null) { addressless.push(channel); continue; }
    const separators = [...new Set(channel.address.replace(/\{[^}]*\}/g, "").match(/[./:]/g) ?? [])].sort().join("");
    const split = separators === "" ? /(?!)/ : new RegExp(`[${separators.replace("/", "\\/")}]`);
    const tokens = channel.address.split(split);
    if (tokens.some((token) => token.includes("{") && !/^\{[^}]*\}$/.test(token))) { linear.push(channel); continue; }
    const group = groups.get(separators) ?? { split, root: node() };
    groups.set(separators, group);
    let at = group.root;
    for (const token of tokens) {
      if (token.startsWith("{")) at = at.wildcard ??= node();
      else {
        const next = at.literal.get(token) ?? node();
        at.literal.set(token, next);
        at = next;
      }
    }
    at.channels.push(channel);
  }
  const index = { groups: [...groups.values()], linear, addressless };
  byProtocol.set(protocol, index);
  return index;
}

function lookup(root: TrieNode, tokens: readonly string[], at = 0, found: ModelChannel[] = []): ModelChannel[] {
  if (at === tokens.length) {
    found.push(...root.channels);
    return found;
  }
  const token = tokens[at]!;
  const literal = root.literal.get(token);
  if (literal) lookup(literal, tokens, at + 1, found);
  if (root.wildcard && token !== "") lookup(root.wildcard, tokens, at + 1, found);
  return found;
}

function findChannels(model: AsyncApiModel, event: MessageEvent): { candidates: ChannelCandidate[]; addressless: string[] } {
  if (event.channel !== undefined) {
    const tagged = model.channels.find((channel) => channel.id === event.channel);
    return { candidates: tagged ? [{ channel: tagged, parameters: 0, literal: Number.MAX_SAFE_INTEGER }] : [], addressless: [] };
  }
  const index = indexFor(model, event.protocol);
  const key = event.protocol === "amqp" ? event.amqp?.routingKey ?? event.destination : event.destination;
  const narrowed = new Set<ModelChannel>(index.linear);
  if (key !== undefined) for (const group of index.groups) for (const channel of lookup(group.root, key.split(group.split))) narrowed.add(channel);
  const candidates: ChannelCandidate[] = [];
  for (const channel of narrowed) {
    const where = destinationsFor(channel, event);
    if (where === undefined || where.template === null || where.against === undefined) continue;
    const compiled = compiledFor(channel, where.template);
    if (compiled.pattern.test(where.against)) candidates.push({ channel, parameters: compiled.parameters, literal: compiled.literal });
  }
  // The most specific first: fewer parameters, then more literal characters (OpenAPI's tie-break, D-55 era); then
  // the document's order, so the result does not depend on the index.
  const order = new Map(model.channels.map((channel, at) => [channel, at]));
  candidates.sort((a, b) => a.parameters - b.parameters || b.literal - a.literal || order.get(a.channel)! - order.get(b.channel)!);
  return { candidates, addressless: index.addressless.map((channel) => channel.id) };
}

// ---- schemas --------------------------------------------------------------------------------------------------

export class SchemaChecks {
  // AsyncAPI Schema is a superset of JSON Schema draft-07: unknown keywords (`discriminator`, `x-…`) are allowed.
  private readonly ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
  private readonly compiled = new WeakMap<object, ValidateFunction>();

  check(schema: object, value: unknown): PayloadIssue[] {
    let validate = this.compiled.get(schema);
    if (!validate) {
      validate = this.ajv.compile(schema);
      this.compiled.set(schema, validate);
    }
    if (validate(value)) return [];
    return (validate.errors ?? []).map(issueOf);
  }
}

const issueOf = (error: ErrorObject): PayloadIssue => {
  const property = error.keyword === "required" ? (error.params as { missingProperty?: string }).missingProperty : undefined;
  return { path: error.instancePath === "" ? "/" : error.instancePath, keyword: error.keyword, ...(property !== undefined ? { property } : {}) };
};

/** `$message.header#/correlationId` or `$message.payload#/orderId` read from a message: present or not. */
export function readRuntimeExpression(expression: string, event: Pick<MessageEvent, "headers" | "payload">): unknown {
  const match = /^\$message\.(header|payload)#(\/.*)?$/.exec(expression);
  if (!match) return undefined;
  let node: unknown = match[1] === "header" ? event.headers : event.payload;
  for (const raw of (match[2] ?? "").split("/").slice(1)) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    node = typeof node === "object" && node !== null ? (node as Record<string, unknown>)[key] : undefined;
  }
  return node;
}

// ---- the match ------------------------------------------------------------------------------------------------

interface OperationCandidate {
  readonly operation: ModelOperation;
  readonly reply: boolean;
  readonly messageIds: readonly string[];
}

/** The application's action a message exercises. */
export const actionFor = (direction: MessageEvent["direction"], perspective: MatchOptions["perspective"] = "application"): Action =>
  perspective === "client" ? (direction === "sent" ? "send" : "receive") : direction === "sent" ? "receive" : "send";

export class AsyncApiMatcher {
  private readonly checks = new SchemaChecks();

  constructor(
    readonly model: AsyncApiModel,
    private readonly options: MatchOptions = {}
  ) {}

  match(event: MessageEvent): MessageMatch {
    const action = actionFor(event.direction, this.options.perspective);
    const { candidates, addressless } = findChannels(this.model, event);
    if (candidates.length === 0) {
      // A tagged message that lives in one channel names its channel, even one with no address.
      const owner = event.message !== undefined ? this.channelOfMessage(event.message) : undefined;
      if (owner) return this.matchOnChannel(owner, event, action, "tagged");
      return {
        match: "undeclared-channel",
        action,
        payload: { checked: false, reason: "no-message" },
        ...(addressless.length > 0 ? { addressless } : {}),
      };
    }
    const [first, second] = candidates;
    const tied = second !== undefined && second.parameters === first!.parameters && second.literal === first!.literal;
    const result = this.matchOnChannel(first!.channel, event, action, event.channel !== undefined ? "tagged" : "matched");
    if (!tied) return result;
    const channels = candidates.filter((c) => c.parameters === first!.parameters && c.literal === first!.literal).map((c) => c.channel.id);
    return { ...result, ambiguous: { ...result.ambiguous, channels } };
  }

  private channelOfMessage(message: string): ModelChannel | undefined {
    const owners = this.model.channels.filter((channel) => channel.messages.some((m) => m.id === message || m.name === message));
    return owners.length === 1 ? owners[0] : undefined;
  }

  private matchOnChannel(channel: ModelChannel, event: MessageEvent, action: Action, kind: "matched" | "tagged"): MessageMatch {
    const base = { channelId: channel.id, address: channel.address, action };
    const operations: OperationCandidate[] = [];
    for (const operation of this.model.operations) {
      if (operation.channelId === channel.id && operation.action === action) {
        operations.push({ operation, reply: false, messageIds: operation.messageIds });
      }
      // A reply travels the other way from its request: a request the app receives is answered by a send.
      if (operation.reply?.channelId === channel.id && operation.action !== action) {
        operations.push({ operation, reply: true, messageIds: operation.reply.messageIds });
      }
    }
    if (operations.length === 0) {
      return { match: "undeclared-direction", ...base, payload: { checked: false, reason: "no-message" } };
    }
    const declared = [...new Set(operations.flatMap((candidate) => candidate.messageIds))];
    const messages = declared.flatMap((id) => channel.messages.filter((message) => message.id === id));
    const identified = this.identify(messages, event);
    if (identified.kind === "undeclared") {
      return { match: "undeclared-message", ...base, payload: { checked: false, reason: "no-message" } };
    }
    if (identified.kind === "none") {
      return {
        match: "unidentified-message",
        ...base,
        operationIds: [...new Set(operations.map((candidate) => candidate.operation.id))],
        payload: { checked: false, reason: "no-message" },
        ambiguous: { messages: messages.map((message) => message.id) },
      };
    }
    const { message } = identified;
    let credited = operations.filter((candidate) => candidate.messageIds.includes(message.id));
    // The same message declared by a plain operation and as a reply: the correlation id settles it, else the plain one.
    if (credited.some((c) => c.reply) && credited.some((c) => !c.reply)) {
      const replyTo = credited.filter((c) => c.reply && c.operation.id === event.inReplyTo);
      credited = replyTo.length > 0 ? replyTo : credited.filter((c) => !c.reply);
    }
    const operationIds = [...new Set(credited.map((candidate) => candidate.operation.id))];
    const ambiguous = {
      ...(operationIds.length > 1 ? { operations: operationIds } : {}),
      ...(identified.tied.length > 1 ? { messages: identified.tied } : {}),
    };
    const correlation = message.correlationId;
    return {
      match: kind,
      ...base,
      operationIds,
      ...(credited.every((c) => c.reply) ? { reply: true } : {}),
      messageId: message.id,
      ...(Object.keys(ambiguous).length > 0 ? { ambiguous } : {}),
      payload: identified.payload,
      ...(correlation !== undefined
        ? { correlationId: { location: correlation, present: readRuntimeExpression(correlation, event) !== undefined } }
        : {}),
    };
  }

  /**
   * Which declared message this is, in order: the message the step named; the only one; those whose headers schema
   * the headers fit (a `type` header with a `const`); those whose payload schema the payload fits. When several fit,
   * the first wins and `tied` names them. When headers left one and its payload does not fit, it is that message,
   * with a schema finding. When none can be told apart, it is unidentified.
   */
  private identify(
    messages: readonly ModelMessage[],
    event: MessageEvent
  ):
    | { kind: "one"; message: ModelMessage; payload: PayloadCheck; tied: string[] }
    | { kind: "none" }
    | { kind: "undeclared" } {
    if (event.message !== undefined) {
      const named = messages.find((message) => message.id === event.message || message.name === event.message);
      return named ? { kind: "one", message: named, payload: this.checkPayload(named, event), tied: [] } : { kind: "undeclared" };
    }
    if (messages.length === 1) {
      const only = messages[0]!;
      return { kind: "one", message: only, payload: this.checkPayload(only, event), tied: [] };
    }
    const byHeaders = messages.filter((message) => message.headers === undefined || this.checks.check(message.headers, event.headers ?? {}).length === 0);
    const narrowed = byHeaders.length > 0 ? byHeaders : messages;
    const checked = narrowed.map((message) => ({ message, payload: this.checkPayload(message, event) }));
    const fitting = checked.filter((entry) => !entry.payload.checked || entry.payload.valid);
    if (fitting.length > 0) {
      return { kind: "one", message: fitting[0]!.message, payload: fitting[0]!.payload, tied: fitting.length > 1 ? fitting.map((e) => e.message.id) : [] };
    }
    if (checked.length === 1) return { kind: "one", message: checked[0]!.message, payload: checked[0]!.payload, tied: [] };
    return { kind: "none" };
  }

  private checkPayload(message: ModelMessage, event: MessageEvent): PayloadCheck {
    if (message.otherSchemaFormat !== undefined) return { checked: false, reason: "schema-format" };
    if (message.payload === undefined) return { checked: false, reason: "no-schema" };
    const issues = this.checks.check(message.payload, event.payload);
    return { checked: true, valid: issues.length === 0, issues };
  }
}
