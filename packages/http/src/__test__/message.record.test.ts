import { AsyncLocalStorage } from "node:async_hooks";

import { clearMaskNames, clearSecrets, registerSecrets } from "@autometa/env";
import { sharedState } from "@autometa/errors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cloudEvents, debezium, defineEnvelope, nest, pubsubPush } from "../envelopes";
import { HTTPServerError } from "../errors";
import { HTTP } from "../http";
import { HTTPRequest } from "../http-request";
import { ledgerPlugin } from "../ledger/ledger";
import { requestMaskLayers } from "../masking";
import { HTTP_EXCHANGE_MEDIA_TYPE, type HttpExchangeRecord } from "../ledger/record";
import { httpClient } from "../runner";
import { capturePlugin } from "../runner/capture";
import { maskRequest } from "../runner/masked-exchange";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";
import { leaks } from "./leaks";

/*
 * A message sent in an envelope, as it is shown: the capture attachment and the request an error holds read the decoded
 * message, and a secret inside an envelope's `data` or attributes is in neither that nor the wire body beside it.
 */

const SECRET = "synthetic secret/token+123";
const push = pubsubPush({ subscription: "projects/shop-project/subscriptions/catalogue" });

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const errorView = sharedState<unknown>("@autometa/http/error-view", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: object }>();
let attached: { mediaType: string; body: string }[] = [];
let sent: HTTPRequest<unknown>[] = [];
let answer: unknown = {};
let status = 200;

beforeEach(() => {
  attached = [];
  sent = [];
  answer = {};
  status = 200;
  attachApi.set({
    tryGetAttachmentContext: () => storage.getStore()?.context,
    attach: async (body: string, mediaType: string) => {
      attached.push({ mediaType, body });
    },
  });
  registerSecrets({ SHOP_TOKEN: SECRET });
  httpClient().factory({ cleanup: { add: () => undefined } } as never);
});

afterEach(() => {
  attachApi.clear();
  errorView.clear();
  clearSecrets();
  clearMaskNames();
});

const transport: HTTPTransport = {
  async send<TRequest, TResponse>(request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    sent.push(request);
    return {
      status: status as StatusCode,
      statusText: status < 300 ? "OK" : "Refused",
      headers: { "content-type": "application/json" },
      data: answer as TResponse,
    };
  },
};

const client = (options: Parameters<typeof HTTP.create>[0] = {}) =>
  HTTP.create({ transport, baseUrl: "https://shop.test", plugins: [ledgerPlugin(), capturePlugin()], ...options });

/** Runs `call` as a step of a scenario does, and returns the text the capture plugin attached. */
async function captured(call: () => Promise<unknown>): Promise<string> {
  await storage.run({ context: { pickle: { id: "p" } } }, call);
  return attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body).join("\n");
}

const wireData = (body: unknown): string => {
  const data = (body as { message: { data: string } }).message.data;
  return Buffer.from(data, "base64").toString("utf8");
};
const sentData = (): string => wireData(sent[0]?.data);

describe("the capture attachment of a message", () => {
  it("shows the decoded message and its attributes first, and the wire body as it was sent", async () => {
    const text = await captured(() =>
      client().message(push, { payload: { op: "u", name: "Lisboa" }, attributes: { origin: "binlog" } }).post()
    );
    expect(text).toContain('message (pubsub-push): {"op":"u","name":"Lisboa"}');
    expect(text).toContain('attributes: {"origin":"binlog"}');
    expect(text).toContain(`wire body: ${JSON.stringify(sent[0]?.data)}`);
    expect(text.indexOf("message (pubsub-push)")).toBeLessThan(text.indexOf("wire body:"));
  });

  it("masks a secret inside the data and the attributes, in the message and in the wire body", async () => {
    const text = await captured(() =>
      client().message(push, { payload: { token: SECRET, id: 7 }, attributes: { auth: SECRET } }).post()
    );
    expect(leaks(text, SECRET)).toBe(false);
    expect(text).toContain('message (pubsub-push): {"token":"‹SHOP_TOKEN›","id":7}');
    expect(text).toContain('attributes: {"auth":"‹SHOP_TOKEN›"}');
    expect(text).toContain("wire body: ");
    // What was sent is untouched.
    expect(sentData()).toContain(SECRET);
  });

  it("masks the fields a mask names in the decoded message, and in the data on the wire", async () => {
    const text = await captured(() =>
      client({ mask: { fields: ["password"] } }).message(push, { payload: { user: "maya", password: "hunter2-hunter2" } }).post()
    );
    expect(leaks(text, "hunter2-hunter2")).toBe(false);
    expect(text).toContain('message (pubsub-push): {"user":"maya","password":"‹masked›"}');
  });

  it("does not show the message when a mask names the data on the wire", async () => {
    const text = await captured(() =>
      client({ mask: { fields: ["message.data"] } }).message(push, { payload: { card: "4242424242" } }).post()
    );
    expect(leaks(text, "4242424242")).toBe(false);
    expect(text).toContain("message (pubsub-push): ‹masked›");
  });

  it("masks in the message what a mask names by its path in a structured CloudEvent's body", async () => {
    const envelope = cloudEvents.structured({ type: "product.updated", source: "/shop" });
    const text = await captured(() =>
      client({ mask: { fields: ["data.card"] } }).message(envelope, { payload: { card: "4242424242", id: 1 } }).post()
    );
    expect(leaks(text, "4242424242")).toBe(false);
    expect(text).toContain('message (cloudevents-structured): {"card":"‹masked›","id":1}');
  });

  it("masks an attribute of a binary CloudEvent whose header a mask names", async () => {
    const envelope = cloudEvents.binary({ type: "product.updated", source: "/shop" });
    const text = await captured(() =>
      client({ mask: { headers: ["ce-session"] } }).message(envelope, { payload: { id: 1 }, attributes: { session: "s-4242424242" } }).post()
    );
    expect(leaks(text, "s-4242424242")).toBe(false);
    expect(text).toContain('attributes: {"session":"‹masked›"}');
    expect(text).toContain("ce-session: ‹masked›");
  });

  it("masks a secret that a binary CloudEvent's header holds percent-encoded", async () => {
    const envelope = cloudEvents.binary({ type: "product.updated", source: "/shop" });
    const text = await captured(() => client().message(envelope, { payload: { id: 1 }, attributes: { auth: SECRET } }).post());
    expect(leaks(text, SECRET)).toBe(false);
    expect(text).not.toContain("synthetic%20secret");
    expect(text).toContain("ce-auth: ‹SHOP_TOKEN›");
  });

  it("keeps a header the step set after the message", async () => {
    const envelope = cloudEvents.binary({ type: "product.updated", source: "/shop" });
    const text = await captured(() =>
      client().message(envelope, { payload: { token: SECRET }, attributes: { auth: SECRET } }).header("ce-auth", "mine").post()
    );
    expect(text).toContain("ce-auth: mine");
    expect(leaks(text, SECRET)).toBe(false);
  });

  it("withholds the wire body when the envelope cannot write the masked message again", async () => {
    const envelope = nest(push, debezium());
    const text = await captured(() =>
      client({ mask: { fields: ["op", "after.card"] } })
        .message(envelope, { payload: { op: "c", after: { card: "4242424242" }, source: { table: "products" } } })
        .post()
    );
    expect(leaks(text, "4242424242")).toBe(false);
    expect(text).toContain("message (pubsub-push > debezium): ");
    expect(text).toContain("wire body: ‹withheld: it holds a masked value›");
  });

  it("masks by name in a payload that is a class instance", async () => {
    class Change {
      constructor(readonly password = "hunter2-hunter2") {}
    }
    const text = await captured(() => client({ mask: { fields: ["password"] } }).message(push, { payload: new Change() }).post());
    expect(leaks(text, "hunter2-hunter2")).toBe(false);
  });

  it("masks a secret inside bytes that are not text", async () => {
    const payload = new Uint8Array([0xff, ...Buffer.from(SECRET), 0x00]);
    const text = await captured(() => client().message(push, { payload }).post());
    expect(leaks(text, SECRET)).toBe(false);
  });

  it("masks a secret in the base64 data of a response, and leaves the response itself alone", async () => {
    const data = Buffer.from(JSON.stringify({ token: SECRET })).toString("base64");
    answer = { receivedMessages: [{ message: { data } }] };
    let received: unknown;
    const text = await captured(async () => {
      received = (await client().post()).data;
    });
    expect(leaks(text, SECRET)).toBe(false);
    expect(text).toContain("receivedMessages");
    expect(received).toEqual({ receivedMessages: [{ message: { data } }] });
  });

  it("leaves base64 data that holds nothing to mask as it was", async () => {
    const data = Buffer.from(JSON.stringify({ id: 7 })).toString("base64");
    answer = { data, other: { data: "password" }, more: { data_base64: data } };
    const text = await captured(() => client({ mask: { fields: ["password"] } }).post());
    expect(text).toContain(JSON.stringify(answer));
  });

  it("names the fields of a message that a rule revealed, in the record", async () => {
    await captured(() =>
      client({ mask: [{ fields: ["**.password"] }] })
        .message(push, { payload: { nested: { password: "hunter2-hunter2" } } })
        .post({ mask: { reveal: { fields: ["nested.password"] } } } as never)
    );
    const record = JSON.parse(attached.find((entry) => entry.mediaType === HTTP_EXCHANGE_MEDIA_TYPE)?.body ?? "{}") as HttpExchangeRecord;
    expect(record.revealed?.fields).toContain("nested.password");
  });
});

describe("a message is read when the request is sent", () => {
  const event = { type: "product.updated", source: "/shop" };
  const change = () => ({ op: "u" as "u" | "d", after: { name: "first" }, source: { table: "products" } });
  const base64Json = (body: unknown): unknown => JSON.parse(wireData(body));
  const asItIs = (body: unknown): unknown => body;
  const member = (body: unknown): unknown => (body as { data: unknown }).data;

  it.each([
    ["pubsub-push", push, base64Json],
    ["cloudevents-structured", cloudEvents.structured(event), member],
    ["cloudevents-binary", cloudEvents.binary(event), asItIs],
    ["pubsub-push > debezium", nest(push, debezium()), base64Json],
    ["cloudevents-structured > debezium", nest(cloudEvents.structured(event), debezium()), member],
    ["cloudevents-binary > debezium", nest(cloudEvents.binary(event), debezium()), asItIs],
  ])("sends, records and shows one and the same payload through %s", async (name, envelope, decoded) => {
    const payload = change();
    const derived = client().message(envelope as never, { payload } as never);
    payload.op = "d";
    payload.after.name = "second";
    const text = await captured(() => derived.post());
    const now = { op: "d", after: { name: "second" }, source: { table: "products" } };
    expect(decoded(sent[0]?.data)).toMatchObject(now);
    expect(sent[0]?.message?.payload).toEqual(now);
    expect(text).toContain(`message (${name}): ${JSON.stringify(now)}`);
    expect(text).toContain(`wire body: ${JSON.stringify(sent[0]?.data)}`);

    // What was sent is what stays recorded, whatever becomes of the object afterwards.
    payload.after.name = "third";
    expect(decoded(sent[0]?.data)).toMatchObject(now);
    expect(sent[0]?.message?.payload).toEqual(now);
  });

  it.each([
    ["pubsub-push", push],
    ["cloudevents-structured", cloudEvents.structured(event)],
    ["cloudevents-binary", cloudEvents.binary(event)],
  ])("writes a masked %s message again from what was sent", async (_name, envelope) => {
    const payload = { token: "none", count: 1 };
    const derived = client().message(envelope, { payload });
    payload.token = SECRET;
    payload.count = 2;
    const text = await captured(() => derived.post());
    expect(leaks(text, SECRET)).toBe(false);
    expect(text).toContain('{"token":"‹SHOP_TOKEN›","count":2}');
    expect(text).not.toContain('"count":1');
    const shown = maskRequest(sent[0] as HTTPRequest<unknown>);
    expect(leaks(JSON.stringify(shown.data), SECRET)).toBe(false);
    expect((shown.message?.payload as { count: number }).count).toBe(2);
  });

  it("writes the headers again from the attributes as they are, and leaves a header the step set", async () => {
    const attributes: Record<string, string> = { tenant: "first", dropped: "yes", auth: "first" };
    const derived = client()
      .message(cloudEvents.binary(event), { payload: { id: 1 }, attributes })
      .header("ce-auth", "mine");
    attributes["tenant"] = "second";
    attributes["added"] = "new";
    delete attributes["dropped"];
    await derived.post();
    expect(sent[0]?.headers).toMatchObject({ "ce-tenant": "second", "ce-added": "new", "ce-auth": "mine" });
    expect(sent[0]?.headers).not.toHaveProperty("ce-dropped");
    expect(sent[0]?.message?.attributes).toEqual({ tenant: "second", added: "new", auth: "first" });
  });

  it("sends nothing when the message can no longer be written", async () => {
    const payload = change();
    const derived = client().message(nest(push, debezium()), { payload });
    (payload as { op: string }).op = "x";
    await expect(derived.post()).rejects.toThrow(/op "x"/);
    expect(sent).toHaveLength(0);
  });

  it("sends bytes as they are when the request is sent", async () => {
    const payload = new Uint8Array([1, 2, 3]);
    const derived = client().message(cloudEvents.binary(event), { payload });
    payload[0] = 9;
    await derived.post();
    payload[0] = 7;
    expect(sent[0]?.data).toEqual(new Uint8Array([9, 2, 3]));
    expect(sent[0]?.message?.payload).toEqual(new Uint8Array([9, 2, 3]));
  });
});

describe("the request an error holds, for a message", () => {
  const thrown = async (): Promise<HTTPServerError> => {
    status = 500;
    const error = await client()
      .throwOnServerError(true)
      .message(push, { payload: { token: SECRET }, attributes: { auth: SECRET } })
      .post()
      .catch((caught: unknown) => caught);
    return error as HTTPServerError;
  };

  it("holds the message and the wire body with the secret masked in both", async () => {
    const error = await thrown();
    expect(error).toBeInstanceOf(HTTPServerError);
    expect(leaks(JSON.stringify(error.request), SECRET)).toBe(false);
    expect(error.request.message).toMatchObject({
      envelope: "pubsub-push",
      payload: { token: "‹SHOP_TOKEN›" },
      attributes: { auth: "‹SHOP_TOKEN›" },
    });
    expect(wireData(error.request.data)).toContain("‹SHOP_TOKEN›");
    expect(sentData()).toContain(SECRET);
  });

  it("is the request itself when the message holds nothing to mask", () => {
    let held: HTTPRequest<unknown> | undefined;
    const spy = { name: "spy", onRequest: (context: { request: HTTPRequest<unknown> }) => void (held = context.request) };
    return client({ plugins: [spy] })
      .message(push, { payload: { id: 7 } })
      .post()
      .then(() => expect(maskRequest(held as HTTPRequest<unknown>)).toBe(held));
  });

  it("does not show an envelope's working parts when the request is inspected", async () => {
    const error = await thrown();
    expect(Object.keys(error.request)).not.toContain("delivery");
  });

  it("withholds what it cannot read back through an envelope that only writes", async () => {
    const oneWay = defineEnvelope({
      name: "one-way",
      wrap: (message) => ({ body: { sealed: Buffer.from(JSON.stringify(message.payload)).toString("base64") } }),
      unwrap: () => {
        throw new Error("sealed");
      },
    });
    const text = await captured(() =>
      client({ mask: { fields: ["sealed"] } }).message(oneWay, { payload: { card: "4242424242" } }).post()
    );
    expect(leaks(text, "4242424242")).toBe(false);
    expect(text).toContain("message (one-way): ‹masked›");
  });
});

describe("what the masking of a message reaches", () => {
  const eventarc = nest(cloudEvents.binary({ type: "product.updated", source: "/shop" }), push);

  it("reaches the data of a delivery inside a delivery", async () => {
    const text = await captured(() => client().message(eventarc, { payload: { token: SECRET } }).post());
    expect(leaks(text, SECRET)).toBe(false);
    expect(text).toContain('message (cloudevents-binary > pubsub-push): {"token":"‹SHOP_TOKEN›"}');
  });

  it("reaches base64 data in a body that is sent or answered as JSON text", async () => {
    const data = Buffer.from(JSON.stringify([{ data: Buffer.from(SECRET).toString("base64") }])).toString("base64");
    const text = await captured(() => client().raw(JSON.stringify({ data, list: [1, { data }] })).post());
    expect(leaks(text, SECRET)).toBe(false);
    expect(sent[0]?.data).toContain(data);
  });

  it("names a secret whose own base64 is the data, as it did before", async () => {
    const data = Buffer.from(SECRET).toString("base64");
    const text = await captured(() => client().raw(JSON.stringify({ data })).post());
    expect(text).toContain('{"data":"‹SHOP_TOKEN›"}');
  });

  it("leaves a text body that only starts like JSON as it is", async () => {
    const text = await captured(() => client().raw("{not json").post());
    expect(text).toContain("{not json");
  });

  it("masks a secret that is a number or the name of a member", async () => {
    registerSecrets({ PIN: "90817263" });
    const text = await captured(() => client().message(push, { payload: { pin: 90817263, [SECRET]: true } }).post());
    expect(leaks(text, SECRET)).toBe(false);
    expect(leaks(text, "90817263")).toBe(false);
  });

  it("shows text, bytes and no payload as they are", async () => {
    const binary = cloudEvents.binary({ type: "t", source: "/s" });
    const text = await captured(async () => {
      await client().message(push, { payload: "plain words" }).post();
      await client().message(push, { payload: new Uint8Array([0xff, 0x00]) }).post();
      await client().message(push, { payload: Buffer.from("some bytes") }).post();
      await client().message(binary, { payload: undefined }).post();
    });
    expect(text).toContain("message (pubsub-push): plain words");
    expect(text).toContain("message (pubsub-push): (2 bytes that are not text)");
    expect(text).toContain("message (pubsub-push): some bytes");
    expect(text).toContain("message (cloudevents-binary): (none)");
  });

  it("shows a payload that JSON cannot write as it was given", async () => {
    const counting = defineEnvelope({ name: "counting", wrap: () => ({ body: "sealed" }), unwrap: () => ({ payload: null }) });
    const text = await captured(() => client().message(counting, { payload: { total: 5n } }).post());
    expect(text).toContain("message (counting): [object Object]");
    expect(text).toContain("wire body: sealed");
  });

  it("masks the message of a request that no longer has its envelope, and withholds the body", () => {
    const request = new HTTPRequest<unknown>();
    request.data = { sealed: Buffer.from(SECRET).toString("base64") };
    request.message = { envelope: "gone", payload: { token: SECRET }, id: "1", time: "2024-05-01T10:00:00.000Z", context: { pubsub: { subscription: SECRET } } };
    const masked = maskRequest(request);
    expect(leaks(JSON.stringify(masked), SECRET)).toBe(false);
  });
});

describe("what a mask of the wire hides stays hidden in the message", () => {
  const card = "4242424242";

  it("masks attributes that a mask of the whole attributes object takes away", async () => {
    const text = await captured(() =>
      client({ mask: { fields: ["message.attributes"] } }).message(push, { payload: { id: 1 }, attributes: { card } }).post()
    );
    expect(leaks(text, card)).toBe(false);
    expect(text).toContain('attributes: {"card":"‹masked›"}');
  });

  it("masks them on the request an error holds", async () => {
    status = 500;
    const error = (await client({ mask: { fields: ["message.attributes"] } })
      .throwOnServerError(true)
      .message(push, { payload: { id: 1 }, attributes: { card } })
      .post()
      .catch((caught: unknown) => caught)) as HTTPServerError;
    expect(leaks(JSON.stringify(error.request), card)).toBe(false);
    expect(error.request.message?.attributes).toEqual({ card: "‹masked›" });
  });

  it("masks attributes that an envelope writes and does not read back", async () => {
    const writesOnly = defineEnvelope({
      name: "writes-attributes",
      wrap: (message) => ({ body: message.payload, headers: { "x-card": String(message.attributes?.["card"]) } }),
      unwrap: (delivery) => ({ payload: delivery.body }),
    });
    const text = await captured(() =>
      client({ mask: { headers: ["x-card"] } }).message(writesOnly, { payload: { id: 1 }, attributes: { card } }).post()
    );
    expect(leaks(text, card)).toBe(false);
    expect(text).toContain('attributes: {"card":"‹masked›"}');
  });

  it("masks a part of the payload that an envelope writes to a header and does not read back", async () => {
    const splits = defineEnvelope({
      name: "splits",
      wrap: (message) => {
        const { card: number, ...rest } = message.payload as { card?: string };
        return { body: rest, headers: { "x-card": String(number) } };
      },
      unwrap: (delivery) => ({ payload: delivery.body }),
    });
    const text = await captured(() => client({ mask: { headers: ["x-card"] } }).message(splits, { payload: { id: 1, card } }).post());
    expect(leaks(text, card)).toBe(false);
    expect(text).toContain('message (splits): {"id":1,"card":"‹masked›"}');
  });

  it("does not keep a header that writing the masked message leaves out", async () => {
    const optional = defineEnvelope({
      name: "optional-header",
      wrap: (message) => {
        const number = (message.payload as { card: string }).card;
        const headers: Record<string, string> = /^\d+$/.test(number) ? { "x-card": number } : {};
        return { body: message.payload, headers };
      },
      unwrap: (delivery) => ({ payload: delivery.body }),
    });
    const text = await captured(() => client({ mask: { fields: ["card"] } }).message(optional, { payload: { card } }).post());
    expect(leaks(text, card)).toBe(false);
  });

  it.each([
    ["a CloudEvent's subject", "ce-subject", "subject"],
    ["a CloudEvent's type", "ce-type", "type"],
    ["a CloudEvent's source", "ce-source", "source"],
  ])("masks the context a mask of a header hides: %s", async (_what, header, member) => {
    status = 500;
    const envelope = cloudEvents.binary({ type: "t", source: "/s" });
    const error = (await client({ mask: { headers: [header] } })
      .throwOnServerError(true)
      .message(envelope, { payload: { id: 1 }, context: { cloudevents: { [member]: card } } })
      .post()
      .catch((caught: unknown) => caught)) as HTTPServerError;
    expect(leaks(JSON.stringify(error.request), card)).toBe(false);
    expect(error.request.message?.context).toEqual({ cloudevents: { [member]: "‹masked›" } });
  });

  it("masks the id and the time a mask of a header hides", async () => {
    status = 500;
    const envelope = cloudEvents.binary({ type: "t", source: "/s" });
    const error = (await client({ mask: { headers: ["ce-id", "ce-time"] } })
      .throwOnServerError(true)
      .message(envelope, { payload: { id: 1 }, id: card, time: "1999-09-09T09:09:09.000Z" })
      .post()
      .catch((caught: unknown) => caught)) as HTTPServerError;
    expect(leaks(JSON.stringify(error.request), card)).toBe(false);
    expect(leaks(JSON.stringify(error.request), "1999-09-09")).toBe(false);
  });

  it("drops the context of a delivery that a mask leaves unreadable", async () => {
    status = 500;
    const error = (await client({ mask: { fields: ["message", "subscription"] } })
      .throwOnServerError(true)
      .message(push, { payload: { id: 1 }, context: { pubsub: { subscription: card } } })
      .post()
      .catch((caught: unknown) => caught)) as HTTPServerError;
    expect(leaks(JSON.stringify(error.request), card)).toBe(false);
  });
});

describe("a message set on a request by hand, with no envelope to read its body", () => {
  it("is hidden when a mask hides something of the body", () => {
    const request = new HTTPRequest<unknown>();
    request.masking = requestMaskLayers({ fields: ["message.attributes"] });
    request.data = { message: { attributes: { card: "4242424242" } } };
    request.message = { envelope: "gone", payload: { id: 1 }, attributes: { card: "4242424242" }, id: "1", time: "t" };
    expect(leaks(JSON.stringify(maskRequest(request)), "4242424242")).toBe(false);
  });
});
