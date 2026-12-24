/*
 * THROWAWAY spike. One model for AsyncAPI 2.x and 3.x documents, the way `@autometa/openapi` reads OpenAPI into
 * operations. Coverage and matching read only this model, so what is version-specific stays in this file.
 *
 * Direction is always the described application's own (3.x `action`): `send` means the application sends on the
 * channel, `receive` that it receives. A 2.x document says the opposite words (`publish` is what *others* publish to
 * the application, so the application receives), and is turned around here.
 */
import { createHash } from "node:crypto";

export type Action = "send" | "receive";

export interface ModelMessage {
  /** Unique in the document: 3.x the key in the channel's `messages`; 2.x `messageId`, else the component key, else `name`. */
  readonly id: string;
  readonly name?: string;
  readonly title?: string;
  readonly contentType?: string;
  /** The payload schema, when it is JSON Schema (AsyncAPI Schema); absent for another `schemaFormat`. */
  readonly payload?: object;
  /** The `schemaFormat` when the payload is not JSON Schema: such a payload is not checked. */
  readonly otherSchemaFormat?: string;
  readonly headers?: object;
  /** `$message.header#/correlationId`, as written. */
  readonly correlationId?: string;
}

export interface ModelParameter {
  readonly name: string;
  readonly enum?: readonly string[];
}

export interface ModelChannel {
  /** 3.x the channel's key; 2.x the address (2.x has no other id). */
  readonly id: string;
  /** The address template, `cafe.{cafeId}.orders.placed`; `null` when the document does not know it (3.x only). */
  readonly address: string | null;
  readonly parameters: readonly ModelParameter[];
  /** Protocols of the servers the channel is on; empty means every server of the document. */
  readonly protocols: readonly string[];
  readonly tags: readonly string[];
  /** Where a binding names the destination for a protocol, instead of the address: `{ amqp: { exchange: "kitchen" } }`. */
  readonly bindings: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly messages: readonly ModelMessage[];
}

export interface ModelOperation {
  readonly id: string;
  readonly action: Action;
  readonly channelId: string;
  /** The messages this operation declares, by message id. 3.x: a subset of the channel's; 2.x: its `message` or `oneOf`. */
  readonly messageIds: readonly string[];
  readonly tags: readonly string[];
  /** 3.x request/reply: the reply's channel and messages. */
  readonly reply?: { readonly channelId: string; readonly messageIds: readonly string[] };
}

export interface AsyncApiModel {
  readonly declaredVersion: string;
  /** `2` or `3`: the one thing a reader of the model may branch on, and only to explain itself. */
  readonly major: 2 | 3;
  readonly title: string;
  readonly version: string;
  readonly hash: string;
  readonly protocols: readonly string[];
  readonly channels: readonly ModelChannel[];
  readonly operations: readonly ModelOperation[];
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Resolves a local `$ref` (`#/a/b`), and follows chains of them. Remote refs are out of the spike. */
function resolver(document: Json) {
  const at = (pointer: string): unknown => {
    if (!pointer.startsWith("#/")) throw new Error(`spike: only local $refs are read, not ${pointer}`);
    let node: unknown = document;
    for (const raw of pointer.slice(2).split("/")) {
      const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
      node = isObject(node) ? node[key] : undefined;
    }
    return node;
  };
  const deref = (value: unknown, seen = new Set<string>()): unknown => {
    if (isObject(value) && typeof value.$ref === "string") {
      if (seen.has(value.$ref)) throw new Error(`spike: $ref cycle at ${value.$ref}`);
      seen.add(value.$ref);
      return deref(at(value.$ref), seen);
    }
    return value;
  };
  /** Deep: every `$ref` inside a schema is inlined, so a validator needs no document. Cycles stop the spike. */
  const inline = (value: unknown, seen: readonly string[] = []): unknown => {
    if (Array.isArray(value)) return value.map((item) => inline(item, seen));
    if (!isObject(value)) return value;
    if (typeof value.$ref === "string") {
      if (seen.includes(value.$ref)) throw new Error(`spike: recursive schema at ${value.$ref}`);
      return inline(at(value.$ref), [...seen, value.$ref]);
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inline(item, seen)]));
  };
  return { at, deref, inline };
}

const tagNames = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap((tag) => (isObject(tag) && typeof tag.name === "string" ? [tag.name] : [])) : [];

const JSON_SCHEMA_FORMATS = /^application\/(vnd\.aai\.asyncapi(\+json|\+yaml)?|schema\+(json|yaml));?/;

function readMessage(id: string, raw: unknown, refs: ReturnType<typeof resolver>, documentFormat?: string): ModelMessage {
  const message = refs.deref(raw);
  if (!isObject(message)) throw new Error(`spike: message ${id} is not an object`);
  // 3.x: a Multi Format Schema object { schemaFormat, schema }; 2.x: schemaFormat beside payload on the message.
  let payload = refs.deref(message.payload);
  let schemaFormat = typeof message.schemaFormat === "string" ? message.schemaFormat : documentFormat;
  if (isObject(payload) && typeof payload.schemaFormat === "string" && "schema" in payload) {
    schemaFormat = payload.schemaFormat;
    payload = payload.schema;
  }
  const jsonSchema = schemaFormat === undefined || JSON_SCHEMA_FORMATS.test(schemaFormat);
  const correlation = refs.deref(message.correlationId);
  return {
    id,
    ...(typeof message.name === "string" ? { name: message.name } : {}),
    ...(typeof message.title === "string" ? { title: message.title } : {}),
    ...(typeof message.contentType === "string" ? { contentType: message.contentType } : {}),
    ...(isObject(payload) && jsonSchema ? { payload: refs.inline(payload) as object } : {}),
    ...(!jsonSchema && schemaFormat !== undefined ? { otherSchemaFormat: schemaFormat } : {}),
    ...(isObject(refs.deref(message.headers)) ? { headers: refs.inline(message.headers) as object } : {}),
    ...(isObject(correlation) && typeof correlation.location === "string" ? { correlationId: correlation.location } : {}),
  };
}

function serverProtocols(document: Json, refs: ReturnType<typeof resolver>): Map<string, string> {
  const protocols = new Map<string, string>();
  if (isObject(document.servers)) {
    for (const [name, raw] of Object.entries(document.servers)) {
      const server = refs.deref(raw);
      if (isObject(server) && typeof server.protocol === "string") protocols.set(name, server.protocol.toLowerCase());
    }
  }
  return protocols;
}

const parametersOf = (raw: unknown, refs: ReturnType<typeof resolver>): ModelParameter[] =>
  isObject(raw)
    ? Object.entries(raw).map(([name, value]) => {
        const parameter = refs.deref(value);
        // 3.x puts `enum` on the parameter; 2.x on its `schema`.
        const source = isObject(parameter) ? (isObject(parameter.schema) ? parameter.schema : parameter) : {};
        const values = Array.isArray(source.enum) ? source.enum.map(String) : undefined;
        return { name, ...(values ? { enum: values } : {}) };
      })
    : [];

const bindingsOf = (raw: unknown, refs: ReturnType<typeof resolver>): Record<string, Record<string, unknown>> => {
  const bindings = refs.deref(raw);
  return isObject(bindings)
    ? Object.fromEntries(Object.entries(bindings).flatMap(([protocol, value]) => (isObject(value) ? [[protocol.toLowerCase(), value]] : [])))
    : {};
};

function readV3(document: Json, refs: ReturnType<typeof resolver>): Pick<AsyncApiModel, "channels" | "operations"> {
  const servers = serverProtocols(document, refs);
  // A message in 3.x is named by the pointer an operation uses to reach it; keep pointer -> (channel, key).
  const byPointer = new Map<string, string>();
  const channels: ModelChannel[] = [];
  for (const [channelId, raw] of Object.entries(isObject(document.channels) ? document.channels : {})) {
    const channel = refs.deref(raw);
    if (!isObject(channel)) continue;
    const messages: ModelMessage[] = [];
    for (const [key, message] of Object.entries(isObject(channel.messages) ? channel.messages : {})) {
      messages.push(readMessage(key, message, refs));
      byPointer.set(`#/channels/${channelId}/messages/${key}`, key);
    }
    const protocols = Array.isArray(channel.servers)
      ? channel.servers.flatMap((server) => {
          const ref = isObject(server) && typeof server.$ref === "string" ? server.$ref : undefined;
          const name = ref?.startsWith("#/servers/") ? ref.slice("#/servers/".length) : undefined;
          const protocol = name !== undefined ? servers.get(name) : undefined;
          return protocol !== undefined ? [protocol] : [];
        })
      : [];
    channels.push({
      id: channelId,
      address: typeof channel.address === "string" ? channel.address : null,
      parameters: parametersOf(channel.parameters, refs),
      protocols: [...new Set(protocols)],
      tags: tagNames(channel.tags),
      bindings: bindingsOf(channel.bindings, refs),
      messages,
    });
  }
  const channelIdOf = (raw: unknown): string => {
    const ref = isObject(raw) && typeof raw.$ref === "string" ? raw.$ref : "";
    if (!ref.startsWith("#/channels/")) throw new Error(`spike: an operation's channel must be a $ref to #/channels/…, not ${ref}`);
    return ref.slice("#/channels/".length);
  };
  const messageIdsOf = (raw: unknown, channelId: string): string[] => {
    // Left out, an operation means every message of its channel.
    if (!Array.isArray(raw)) return channels.find((channel) => channel.id === channelId)?.messages.map((message) => message.id) ?? [];
    return raw.flatMap((entry) => {
      const ref = isObject(entry) && typeof entry.$ref === "string" ? entry.$ref : "";
      const id = byPointer.get(ref);
      return id !== undefined ? [id] : [];
    });
  };
  const operations: ModelOperation[] = [];
  for (const [id, raw] of Object.entries(isObject(document.operations) ? document.operations : {})) {
    const operation = refs.deref(raw);
    if (!isObject(operation) || (operation.action !== "send" && operation.action !== "receive")) continue;
    const channelId = channelIdOf(operation.channel);
    const reply = refs.deref(operation.reply);
    const replyChannel = isObject(reply) && reply.channel !== undefined ? channelIdOf(reply.channel) : undefined;
    operations.push({
      id,
      action: operation.action,
      channelId,
      messageIds: messageIdsOf(operation.messages, channelId),
      tags: tagNames(operation.tags),
      ...(replyChannel !== undefined && isObject(reply)
        ? { reply: { channelId: replyChannel, messageIds: messageIdsOf(reply.messages, replyChannel) } }
        : {}),
    });
  }
  return { channels, operations };
}

function readV2(document: Json, refs: ReturnType<typeof resolver>): Pick<AsyncApiModel, "channels" | "operations"> {
  const servers = serverProtocols(document, refs);
  const componentKey = new Map<unknown, string>();
  const components = isObject(document.components) && isObject(document.components.messages) ? document.components.messages : {};
  for (const [key, value] of Object.entries(components)) componentKey.set(refs.deref(value), key);
  const documentFormat = typeof document.defaultContentType === "string" ? undefined : undefined;
  const channels: ModelChannel[] = [];
  const operations: ModelOperation[] = [];
  for (const [address, raw] of Object.entries(isObject(document.channels) ? document.channels : {})) {
    const channel = refs.deref(raw);
    if (!isObject(channel)) continue;
    const messages = new Map<string, ModelMessage>();
    // 2.x: `publish` is what others publish to the application (it receives); `subscribe` is what others subscribe
    // to (it sends). Turned around once, here.
    for (const [verb, action] of [["publish", "receive"], ["subscribe", "send"]] as const) {
      const operation = refs.deref(channel[verb]);
      if (!isObject(operation)) continue;
      const declared = refs.deref(operation.message);
      const list = isObject(declared) && Array.isArray(declared.oneOf) ? declared.oneOf : declared !== undefined ? [declared] : [];
      const ids: string[] = [];
      list.forEach((entry, index) => {
        const message = refs.deref(entry);
        if (!isObject(message)) return;
        const id =
          (typeof message.messageId === "string" ? message.messageId : undefined) ??
          componentKey.get(message) ??
          (typeof message.name === "string" ? message.name : undefined) ??
          `${address}#${verb}${index}`;
        if (!messages.has(id)) messages.set(id, readMessage(id, message, refs, documentFormat));
        ids.push(id);
      });
      operations.push({
        // 2.x operationId is optional; the derived id is the channel and verb.
        id: typeof operation.operationId === "string" ? operation.operationId : `${verb} ${address}`,
        action,
        channelId: address,
        messageIds: ids,
        tags: tagNames(operation.tags),
      });
    }
    const names = Array.isArray(channel.servers) ? channel.servers.filter((name): name is string => typeof name === "string") : [];
    channels.push({
      id: address,
      address,
      parameters: parametersOf(channel.parameters, refs),
      protocols: [...new Set(names.flatMap((name) => (servers.has(name) ? [servers.get(name) as string] : [])))],
      tags: [],
      bindings: bindingsOf(channel.bindings, refs),
      messages: [...messages.values()],
    });
  }
  return { channels, operations };
}

/** Reads an AsyncAPI 2.x or 3.x document (JSON, already parsed) into the model. */
export function readAsyncApi(document: unknown, text = JSON.stringify(document)): AsyncApiModel {
  if (!isObject(document) || typeof document.asyncapi !== "string") throw new Error("spike: not an AsyncAPI document");
  const declaredVersion = document.asyncapi;
  const major = declaredVersion.startsWith("3.") ? 3 : declaredVersion.startsWith("2.") ? 2 : undefined;
  if (major === undefined) throw new Error(`spike: AsyncAPI ${declaredVersion} is not read`);
  const refs = resolver(document);
  const { channels, operations } = major === 3 ? readV3(document, refs) : readV2(document, refs);
  const info = isObject(document.info) ? document.info : {};
  return {
    declaredVersion,
    major,
    title: typeof info.title === "string" ? info.title : "",
    version: typeof info.version === "string" ? info.version : "",
    hash: `sha256:${createHash("sha256").update(text).digest("hex")}`,
    protocols: [...serverProtocols(document, refs).values()],
    channels,
    operations,
  };
}
