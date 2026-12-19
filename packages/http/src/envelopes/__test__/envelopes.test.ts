import { describe, expect, it } from "vitest";
import {
  EnvelopeError,
  cloudEvents,
  debezium,
  defineEnvelope,
  nest,
  pubsubPush,
  type Envelope,
  type Message,
} from "../index";

/**
 * Golden bodies.
 *
 * Pub/Sub push: the body of "Push subscriptions" in the Google Cloud Pub/Sub documentation
 * (https://cloud.google.com/pubsub/docs/push, "Receive messages using push", as published in December 2026): a `message`
 * with `data` (base64), `messageId` and `message_id`, `publishTime` and `publish_time`, and the `subscription` path. The
 * documentation's own example data is "Hello Cloud Pub/Sub! Here is my message".
 *
 * CloudEvents: "HTTP Protocol Binding for CloudEvents", version 1.0.2, sections 3.1 (binary content mode: `ce-` headers,
 * `Content-Type` for `datacontenttype`, percent-encoding of header values) and 3.2 (structured content mode:
 * `application/cloudevents+json`), with "JSON Event Format for CloudEvents", version 1.0.2 (`data`, `data_base64`).
 *
 * Eventarc is not an envelope of its own: "Eventarc event format" (https://cloud.google.com/eventarc/docs/cloudevents)
 * says a Pub/Sub trigger delivers a binary CloudEvent of type `google.cloud.pubsub.topic.v1.messagePublished`, source
 * `//pubsub.googleapis.com/TOPIC`, whose body is the Pub/Sub push message. That is `nest(cloudEvents.binary(...),
 * pubsubPush(...))`, and it has a golden test below.
 *
 * Debezium: "Debezium connector for MySQL", documentation 3.7, "Change events": the value of a change event has `before`,
 * `after`, `source` (connector, db, table, `file`, `pos`, `row`, `ts_ms`, ...), `op` (`c` create, `u` update, `d` delete,
 * `r` snapshot read) and `ts_ms`.
 */

const HELLO = "Hello Cloud Pub/Sub! Here is my message";
const HELLO_BASE64 = "SGVsbG8gQ2xvdWQgUHViL1N1YiEgSGVyZSBpcyBteSBtZXNzYWdl";
const SUBSCRIPTION = "projects/myproject/subscriptions/mysubscription";
const PUBLISH_TIME = "2021-02-26T19:13:55.749Z";

const base64 = (value: string) => Buffer.from(value, "utf8").toString("base64");

/** A message without the context it was read with: what `wrap` was given, for the round trips. */
const sansContext = (message: Message): Message => {
  const { context: _context, ...rest } = message;
  return rest;
};

function caught(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a throw");
}

/** What Eventarc POSTs for a Pub/Sub trigger, as a composition: a binary CloudEvent around a Pub/Sub push body. */
const eventarc = nest(
  cloudEvents.binary({
    type: "google.cloud.pubsub.topic.v1.messagePublished",
    source: "//pubsub.googleapis.com/projects/myproject/topics/product-events",
    datacontenttype: "application/json; charset=utf-8",
  }),
  pubsubPush({ subscription: SUBSCRIPTION })
);

const change = {
  op: "u",
  before: { id: 7, name: "Espresso" },
  after: { id: 7, name: "Lisboa" },
  source: { connector: "mysql", db: "shop", table: "products", file: "mysql-bin.000003", pos: 4711, row: 0, ts_ms: 1714557600000 },
  ts_ms: 1714557600123,
};

const messages: ReadonlyArray<readonly [string, Message]> = [
  ["an object", { payload: { product: { entityId: "p-1", name: "Espresso" } }, id: "m-1", time: "2024-05-01T10:00:00.000Z" }],
  ["an array", { payload: [1, "two", { three: 3 }], id: "m-2", time: "2024-05-01T10:00:00.000Z" }],
  ["text", { payload: "plain text, not JSON", id: "m-3", time: "2024-05-01T10:00:00.000Z" }],
  ["bytes", { payload: new Uint8Array([0xff, 0xfe, 0x00, 0x80]), id: "m-4", time: "2024-05-01T10:00:00.000Z" }],
  [
    "an object with attributes",
    {
      payload: { op: "u" },
      attributes: { origin: "binlog", tenant: "acme" },
      id: "m-5",
      time: "2024-05-01T10:00:00.000Z",
    },
  ],
];

const envelopes: ReadonlyArray<readonly [string, Envelope]> = [
  ["pubsubPush", pubsubPush({ subscription: SUBSCRIPTION })],
  [
    "cloudEvents.structured",
    cloudEvents.structured({ type: "com.example.product.updated", source: "/shop/products" }),
  ],
  [
    "cloudEvents.binary",
    cloudEvents.binary({ type: "com.example.product.updated", source: "/shop/products" }),
  ],
  ["a binary CloudEvent around a Pub/Sub push (Eventarc)", eventarc],
];

describe("every envelope round-trips: unwrap(wrap(m)) equals m", () => {
  for (const [name, envelope] of envelopes) {
    describe(name, () => {
      for (const [label, message] of messages) {
        it(`for ${label}`, () => {
          expect(sansContext(envelope.unwrap(envelope.wrap(message)))).toEqual(message);
        });
      }
      it("names itself", () => {
        expect(envelope.name).toMatch(/^[a-z >-]+$/);
      });
      it("fills the id and the time when the message has none", () => {
        const before = Date.now();
        const unwrapped = envelope.unwrap(envelope.wrap({ payload: { a: 1 } }));
        expect(unwrapped.payload).toEqual({ a: 1 });
        expect(unwrapped.id).toEqual(expect.any(String));
        expect(unwrapped.id).not.toBe("");
        expect(Date.parse(unwrapped.time ?? "")).toBeGreaterThanOrEqual(before - 1);
      });
    });
  }

  it("survives a trip through JSON text, which is what the wire does to an object body", () => {
    for (const [, envelope] of envelopes) {
      const message: Message = { payload: { a: [1, 2] }, id: "m-9", time: "2024-05-01T10:00:00.000Z" };
      const delivery = envelope.wrap(message);
      const onTheWire = typeof delivery.body === "object" && delivery.body !== null && !(delivery.body instanceof Uint8Array)
        ? JSON.stringify(delivery.body)
        : delivery.body;
      expect(sansContext(envelope.unwrap({ body: onTheWire, headers: delivery.headers }))).toEqual(message);
    }
  });
});

describe("pubsubPush", () => {
  const envelope = pubsubPush({ subscription: SUBSCRIPTION });

  it("wraps as the Pub/Sub push body, with both spellings of the id and the time", () => {
    const delivery = envelope.wrap({ payload: HELLO, id: "2070443601311540", time: PUBLISH_TIME });
    expect(delivery.body).toEqual({
      message: {
        data: HELLO_BASE64,
        messageId: "2070443601311540",
        message_id: "2070443601311540",
        publishTime: PUBLISH_TIME,
        publish_time: PUBLISH_TIME,
      },
      subscription: SUBSCRIPTION,
    });
    expect(delivery.headers).toEqual({ "content-type": "application/json" });
  });

  it("carries attributes and the ordering key", () => {
    const ordered = pubsubPush({ subscription: SUBSCRIPTION, orderingKey: "product-1" });
    const body = ordered.wrap({ payload: "x", attributes: { key: "value" }, id: "1", time: PUBLISH_TIME }).body as {
      message: Record<string, unknown>;
    };
    expect(body.message.attributes).toEqual({ key: "value" });
    expect(body.message.orderingKey).toBe("product-1");
  });

  it("unwraps the documentation's push body", () => {
    const golden = {
      message: {
        attributes: { key: "value" },
        data: HELLO_BASE64,
        messageId: "2070443601311540",
        message_id: "2070443601311540",
        publishTime: PUBLISH_TIME,
        publish_time: PUBLISH_TIME,
        orderingKey: "key",
      },
      subscription: SUBSCRIPTION,
    };
    expect(sansContext(envelope.unwrap({ body: golden }))).toEqual({
      payload: HELLO,
      attributes: { key: "value" },
      id: "2070443601311540",
      time: PUBLISH_TIME,
    });
  });

  it("reads the snake_case spellings when they are the only ones", () => {
    const body = { message: { data: base64('{"a":1}'), message_id: "7", publish_time: PUBLISH_TIME }, subscription: SUBSCRIPTION };
    expect(sansContext(envelope.unwrap({ body }))).toEqual({ payload: { a: 1 }, id: "7", time: PUBLISH_TIME });
  });

  it("also reads a bare message and one element of the emulator's pull answer", () => {
    const bare = { data: base64('{"a":1}'), attributes: { k: "v" }, messageId: "7", publishTime: PUBLISH_TIME };
    const expected = { payload: { a: 1 }, attributes: { k: "v" }, id: "7", time: PUBLISH_TIME };
    expect(sansContext(envelope.unwrap({ body: bare }))).toEqual(expected);
    expect(sansContext(envelope.unwrap({ body: { ackId: "ack-1", message: bare } }))).toEqual(expected);
  });

  it("reads a body that is still JSON text", () => {
    const text = JSON.stringify({ message: { data: base64("hi"), messageId: "1" }, subscription: SUBSCRIPTION });
    expect(envelope.unwrap({ body: text }).payload).toBe("hi");
  });

  it("reads a bare message that has only attributes, as it reads one inside { message }", () => {
    const expected = { payload: "", attributes: { event: "ping" } };
    expect(envelope.unwrap({ body: { attributes: { event: "ping" } } })).toEqual(expected);
    expect(envelope.unwrap({ body: { message: { attributes: { event: "ping" } } } })).toEqual(expected);
  });

  it("refuses data that is not whole base64: a stray character, a bad length, padding in the middle", () => {
    for (const data of ["a", "a=", "abc", "ab=c", "a===", "ab==cd==", "====", "SGVs bG8=", "SGVsbG8"]) {
      const error = caught(() => envelope.unwrap({ body: { message: { data } } }));
      expect(error, data).toBeInstanceOf(EnvelopeError);
      expect(error.message, data).toContain("AM4509");
      expect(error.message, data).toContain("not base64");
    }
  });

  it("reads data that is whole base64, padded as the length needs", () => {
    const read = (data: string) => envelope.unwrap({ body: { message: { data } } }).payload;
    expect(read("")).toBe("");
    expect(read("YQ==")).toBe("a");
    expect(read("YWI=")).toBe("ab");
    expect(read("YWJj")).toBe("abc");
  });

  it("gives parsed JSON for JSON bytes, else text, else bytes", () => {
    const read = (data: string) => envelope.unwrap({ body: { message: { data } } }).payload;
    expect(read(base64('{"a":1}'))).toEqual({ a: 1 });
    expect(read(base64("just text"))).toBe("just text");
    expect(read(Buffer.from([0xff, 0xfe]).toString("base64"))).toEqual(new Uint8Array([0xff, 0xfe]));
  });
});

describe("cloudEvents.structured", () => {
  const envelope = cloudEvents.structured({
    type: "com.example.someevent",
    source: "/mycontext",
    subject: "product-1",
  });

  it("wraps as an application/cloudevents+json body (JSON event format 1.0.2)", () => {
    const delivery = envelope.wrap({
      payload: { hello: "world" },
      attributes: { comexampleextension1: "value" },
      id: "A234-1234-1234",
      time: "2018-04-05T17:31:00Z",
    });
    expect(delivery.headers).toEqual({ "content-type": "application/cloudevents+json" });
    expect(delivery.body).toEqual({
      specversion: "1.0",
      type: "com.example.someevent",
      source: "/mycontext",
      subject: "product-1",
      id: "A234-1234-1234",
      time: "2018-04-05T17:31:00Z",
      comexampleextension1: "value",
      datacontenttype: "application/json",
      data: { hello: "world" },
    });
  });

  it("puts text in data as a string and bytes in data_base64, each with a content type that says which", () => {
    const text = envelope.wrap({ payload: "<much wow=\"xml\"/>", id: "1", time: "2018-04-05T17:31:00Z" }).body as Record<string, unknown>;
    expect(text.data).toBe('<much wow="xml"/>');
    expect(text.datacontenttype).toBe("text/plain");
    const bytes = envelope.wrap({ payload: new Uint8Array([1, 2, 3]), id: "1", time: "2018-04-05T17:31:00Z" }).body as Record<string, unknown>;
    expect(bytes.data_base64).toBe("AQID");
    expect(bytes).not.toHaveProperty("data");
    expect(bytes.datacontenttype).toBe("application/octet-stream");
  });

  it("takes the datacontenttype from the options", () => {
    const xml = cloudEvents.structured({ type: "t", source: "/s", datacontenttype: "text/xml" });
    const body = xml.wrap({ payload: "<a/>", id: "1", time: "2018-04-05T17:31:00Z" }).body as Record<string, unknown>;
    expect(body.datacontenttype).toBe("text/xml");
    expect(xml.unwrap({ body }).payload).toBe("<a/>");
  });

  it("unwraps the specification's example, including its extension attributes", () => {
    const golden = {
      specversion: "1.0",
      type: "com.example.someevent",
      source: "/mycontext",
      id: "A234-1234-1234",
      time: "2018-04-05T17:31:00Z",
      comexampleextension1: "value",
      comexampleothervalue: 5,
      datacontenttype: "text/xml",
      data: '<much wow="xml"/>',
    };
    expect(sansContext(envelope.unwrap({ body: golden, headers: { "Content-Type": "application/cloudevents+json; charset=UTF-8" } }))).toEqual({
      payload: '<much wow="xml"/>',
      attributes: { comexampleextension1: "value", comexampleothervalue: "5" },
      id: "A234-1234-1234",
      time: "2018-04-05T17:31:00Z",
    });
  });

  it("keeps a JSON string in data as a string, and a missing datacontenttype means JSON", () => {
    const body = { specversion: "1.0", type: "t", source: "/s", id: "1", data: '{"not":"parsed again"}' };
    expect(envelope.unwrap({ body }).payload).toBe('{"not":"parsed again"}');
    expect(envelope.unwrap({ body: { ...body, data: { a: 1 } } }).payload).toEqual({ a: 1 });
  });

  it("refuses data_base64 that is not whole base64", () => {
    const body = { specversion: "1.0", type: "t", source: "/s", id: "1" };
    for (const data_base64 of ["a", "a=", "ab=c"]) {
      const error = caught(() => envelope.unwrap({ body: { ...body, data_base64 } }));
      expect(error.message).toContain("AM4509");
      expect(error.message).toContain("data_base64");
    }
  });

  it("refuses a data_base64 that is present and not text, and data and data_base64 together", () => {
    const body = { specversion: "1.0", type: "t", source: "/s", id: "1" };
    for (const data_base64 of [123, { a: 1 }, null, true, ["YQ=="]]) {
      const error = caught(() => envelope.unwrap({ body: { ...body, data_base64 } }));
      expect(error, JSON.stringify(data_base64)).toBeInstanceOf(EnvelopeError);
      expect(error.message).toContain("AM4509");
      expect(error.message).toContain("data_base64");
    }
    const both = caught(() => envelope.unwrap({ body: { ...body, data: { a: 1 }, data_base64: "YQ==" } }));
    expect(both.message).toContain("AM4509");
    expect(both.message).toContain("data");
    expect(both.message).toContain("data_base64");
    expect(both.message).toContain("both");
  });

  it("refuses an extension attribute a CloudEvent cannot carry", () => {
    const error = caught(() => envelope.wrap({ payload: 1, attributes: { "Not-Valid": "x" } }));
    expect(error).toBeInstanceOf(EnvelopeError);
    expect(error.message).toMatch(/^AM4509: /);
    expect(error.message).toContain("Not-Valid");
    const reserved = caught(() => envelope.wrap({ payload: 1, attributes: { type: "x" } }));
    expect(reserved.message).toContain("AM4509");
    expect(reserved.message).toContain('"type"');
  });
});

describe("cloudEvents.binary", () => {
  const envelope = cloudEvents.binary({ type: "com.example.someevent", source: "/mycontext/subcontext", subject: "product-1" });

  it("wraps as ce- headers with the payload as the body (HTTP protocol binding 1.0.2, 3.1)", () => {
    const delivery = envelope.wrap({
      payload: { hello: "world" },
      attributes: { comexampleextension1: "value" },
      id: "1234-1234-1234",
      time: "2018-04-05T17:31:00Z",
    });
    expect(delivery.headers).toEqual({
      "ce-specversion": "1.0",
      "ce-type": "com.example.someevent",
      "ce-time": "2018-04-05T17:31:00Z",
      "ce-id": "1234-1234-1234",
      "ce-source": "/mycontext/subcontext",
      "ce-subject": "product-1",
      "ce-comexampleextension1": "value",
      "content-type": "application/json",
    });
    expect(delivery.body).toEqual({ hello: "world" });
  });

  it("percent-encodes header values as 3.1.3.2 says: space, quote, percent and non-ASCII", () => {
    const delivery = envelope.wrap({
      payload: "x",
      attributes: { note: 'Euro € 😀 "100%"' },
      id: "1",
      time: "2018-04-05T17:31:00Z",
    });
    expect(delivery.headers?.["ce-note"]).toBe("Euro%20%E2%82%AC%20%F0%9F%98%80%20%22100%25%22");
    expect(envelope.unwrap(delivery).attributes).toEqual({ note: 'Euro € 😀 "100%"' });
  });

  it("sends JSON text for a string payload when the content type is JSON, and unwraps it again", () => {
    const json = cloudEvents.binary({ type: "t", source: "/s", datacontenttype: "application/json" });
    const delivery = json.wrap({ payload: "hello", id: "1", time: "2018-04-05T17:31:00Z" });
    expect(delivery.body).toBe('"hello"');
    expect(json.unwrap(delivery).payload).toBe("hello");
  });

  it("unwraps header names in any case, and a body that arrived as text or bytes", () => {
    const headers = {
      "CE-SpecVersion": "1.0",
      "CE-Type": "t",
      "CE-Source": "/s",
      "CE-ID": "abc",
      "Content-Type": "application/json; charset=utf-8",
    };
    expect(sansContext(envelope.unwrap({ body: '{"a":1}', headers }))).toEqual({ payload: { a: 1 }, id: "abc" });
    expect(envelope.unwrap({ body: new TextEncoder().encode('{"a":1}'), headers }).payload).toEqual({ a: 1 });
    expect(envelope.unwrap({ body: { a: 1 }, headers }).payload).toEqual({ a: 1 });
  });
});

describe("Eventarc, as a composition: nest(cloudEvents.binary(...), pubsubPush(...))", () => {
  it("wraps as what Eventarc POSTs for a Pub/Sub trigger: a binary CloudEvent around the push body", () => {
    const delivery = eventarc.wrap({ payload: HELLO, id: "2070443601311540", time: PUBLISH_TIME });
    expect(delivery.headers).toEqual({
      "ce-specversion": "1.0",
      "ce-type": "google.cloud.pubsub.topic.v1.messagePublished",
      "ce-source": "//pubsub.googleapis.com/projects/myproject/topics/product-events",
      "ce-id": "2070443601311540",
      "ce-time": PUBLISH_TIME,
      "content-type": "application/json; charset=utf-8",
    });
    expect(delivery.body).toEqual({
      message: {
        data: HELLO_BASE64,
        messageId: "2070443601311540",
        message_id: "2070443601311540",
        publishTime: PUBLISH_TIME,
        publish_time: PUBLISH_TIME,
      },
      subscription: SUBSCRIPTION,
    });
  });

  it("gives the attributes to the Pub/Sub message, not to the CloudEvent", () => {
    const delivery = eventarc.wrap({ payload: "x", attributes: { key: "value" }, id: "1", time: PUBLISH_TIME });
    expect(delivery.headers).not.toHaveProperty("ce-key");
    expect((delivery.body as { message: { attributes: unknown } }).message.attributes).toEqual({ key: "value" });
  });

  it("names the layer that does not fit when the delivery is not its shape", () => {
    const noHeaders = caught(() => eventarc.unwrap({ body: { message: { data: "" } }, headers: {} }));
    expect(noHeaders).toBeInstanceOf(EnvelopeError);
    expect(noHeaders.message).toContain("cloudevents-binary");
    const wrongBody = caught(() => eventarc.unwrap({ body: { nope: 1 }, headers: eventarc.wrap({ payload: 1 }).headers }));
    expect(wrongBody.message).toContain("pubsub-push");
    expect(wrongBody.message).toContain("found an object with the keys nope");
  });
});

describe("debezium: a Debezium change event as the payload", () => {
  const envelope = debezium();

  it("wraps a change as the event value: before, after, source, op and ts_ms", () => {
    const delivery = envelope.wrap({ payload: change });
    expect(delivery.body).toEqual(change);
    expect(delivery.headers).toBeUndefined();
  });

  it("writes before and after as null when a change leaves them out, as Debezium does for a create and a delete", () => {
    const created = envelope.wrap({ payload: { op: "c", after: { id: 1 }, source: { table: "products" }, ts_ms: 5 } }).body;
    expect(created).toEqual({ op: "c", before: null, after: { id: 1 }, source: { table: "products" }, ts_ms: 5 });
    const deleted = envelope.wrap({ payload: { op: "d", before: { id: 1 }, source: { table: "products" }, ts_ms: 5 } }).body;
    expect(deleted).toEqual({ op: "d", before: { id: 1 }, after: null, source: { table: "products" }, ts_ms: 5 });
  });

  it("takes ts_ms from the message's time when the change has none", () => {
    const body = envelope.wrap({ payload: { op: "r", after: { id: 1 }, source: {} }, time: "2024-05-01T10:00:00.000Z" }).body;
    expect((body as { ts_ms: number }).ts_ms).toBe(Date.parse("2024-05-01T10:00:00.000Z"));
  });

  it("round-trips a change, as an object or as JSON text", () => {
    expect(envelope.unwrap(envelope.wrap({ payload: change }))).toEqual({ payload: change });
    expect(envelope.unwrap({ body: JSON.stringify(change) })).toEqual({ payload: change });
  });

  it("reads the value of a JSON converter that writes schemas, which keeps it under payload", () => {
    expect(envelope.unwrap({ body: { schema: { type: "struct" }, payload: change } })).toEqual({ payload: change });
  });

  it("refuses an op Debezium does not write, and a change with no source", () => {
    expect(caught(() => envelope.wrap({ payload: { ...change, op: "x" } })).message).toContain('op "x"');
    expect(caught(() => envelope.wrap({ payload: { op: "c", after: {} } })).message).toContain("source");
    expect(caught(() => envelope.wrap({ payload: "not a change" })).message).toContain("AM4509");
  });
});

describe("nest(outer, inner): an outer delivery around an inner payload", () => {
  const pushed = nest(pubsubPush({ subscription: SUBSCRIPTION }), debezium());

  it("is named by its layers, outer first", () => {
    expect(pushed.name).toBe("pubsub-push > debezium");
    expect(eventarc.name).toBe("cloudevents-binary > pubsub-push");
    expect(nest(eventarc, debezium()).name).toBe("cloudevents-binary > pubsub-push > debezium");
  });

  it("wraps a Debezium change inside a Pub/Sub push: the inner output is the outer's payload", () => {
    const delivery = pushed.wrap({ payload: change, attributes: { source: "binlog" }, id: "42", time: PUBLISH_TIME });
    const body = delivery.body as { message: { data: string; attributes: unknown; messageId: string }; subscription: string };
    expect(JSON.parse(Buffer.from(body.message.data, "base64").toString("utf8"))).toEqual(change);
    expect(body.message.attributes).toEqual({ source: "binlog" });
    expect(body.message.messageId).toBe("42");
    expect(body.subscription).toBe(SUBSCRIPTION);
  });

  it("unwraps in reverse and gives back the change, with the Pub/Sub attributes, id and time", () => {
    const message = { payload: change, attributes: { source: "binlog" }, id: "42", time: PUBLISH_TIME };
    expect(sansContext(pushed.unwrap(pushed.wrap(message)))).toEqual(message);
  });

  it("round-trips through three layers: a Debezium change in a Pub/Sub push in a binary CloudEvent", () => {
    const three = nest(eventarc, debezium());
    const message = { payload: change, attributes: { source: "binlog" }, id: "42", time: PUBLISH_TIME };
    const delivery = three.wrap(message);
    expect(delivery.headers).toMatchObject({ "ce-id": "42", "ce-type": "google.cloud.pubsub.topic.v1.messagePublished" });
    expect(sansContext(three.unwrap(delivery))).toEqual(message);
    // and over the wire, where the body is JSON text
    expect(sansContext(three.unwrap({ body: JSON.stringify(delivery.body), headers: delivery.headers }))).toEqual(message);
  });

  it("is itself an envelope, so it nests again and goes through defineEnvelope", () => {
    expect(defineEnvelope(pushed)).toBe(pushed);
  });

  it("raises the inner layer's AM4509 when the payload is not what the inner envelope reads", () => {
    const delivery = pubsubPush({ subscription: SUBSCRIPTION }).wrap({ payload: { just: "json" } });
    const error = caught(() => pushed.unwrap(delivery));
    expect(error).toBeInstanceOf(EnvelopeError);
    expect(error.message).toContain("debezium");
    expect(error.message).toContain("found an object with the keys just");
  });

  it("raises the outer layer's AM4509 when the delivery is not the outer shape", () => {
    const error = caught(() => pushed.unwrap({ body: change }));
    expect(error.message).toContain("pubsub-push");
  });
});

describe("unwrap of a wrong shape is AM4509, and names what it found", () => {
  it("pubsubPush: a CloudEvents structured body", () => {
    const body = { specversion: "1.0", id: "1", type: "t", source: "/s", data: {} };
    const error = caught(() => pubsubPush({ subscription: SUBSCRIPTION }).unwrap({ body }));
    expect(error).toBeInstanceOf(EnvelopeError);
    expect((error as EnvelopeError).code).toBe("AM4509");
    expect(error.message).toMatch(/^AM4509: /);
    expect(error.message).toContain("pubsub-push");
    expect(error.message).toContain("found an object with the keys specversion, id, type, source, data");
  });

  it("pubsubPush: data that is not base64 text, and a body that is not JSON", () => {
    const envelope = pubsubPush({ subscription: SUBSCRIPTION });
    expect(caught(() => envelope.unwrap({ body: { message: { data: 42 } } })).message).toContain("data");
    expect(caught(() => envelope.unwrap({ body: "not json" })).message).toContain('found text "not json"');
    expect(caught(() => envelope.unwrap({ body: undefined })).message).toContain("found no body");
    expect(caught(() => envelope.unwrap({ body: [1, 2] })).message).toContain("found an array");
  });

  it("cloudEvents.structured: a Pub/Sub body, and a wrong specversion", () => {
    const envelope = cloudEvents.structured({ type: "t", source: "/s" });
    const pubsub = { message: { data: "" }, subscription: SUBSCRIPTION };
    const error = caught(() => envelope.unwrap({ body: pubsub, headers: { "content-type": "application/json" } }));
    expect(error.message).toContain("AM4509");
    expect(error.message).toContain("cloudevents-structured");
    expect(error.message).toContain("specversion");
    expect(error.message).toContain("found an object with the keys message, subscription");
    expect(error.message).toContain("content-type application/json");
    const old = caught(() => envelope.unwrap({ body: { specversion: "0.3", id: "1", type: "t", source: "/s" } }));
    expect(old.message).toContain('specversion "0.3"');
  });

  it("cloudEvents.binary: no ce- headers, naming the headers it did find", () => {
    const envelope = cloudEvents.binary({ type: "t", source: "/s" });
    const error = caught(() => envelope.unwrap({ body: {}, headers: { "Content-Type": "application/json", "x-request-id": "1" } }));
    expect(error.message).toContain("AM4509");
    expect(error.message).toContain("cloudevents-binary");
    expect(error.message).toContain("ce-specversion");
    expect(error.message).toContain("found the headers Content-Type, x-request-id");
    const partial = caught(() => envelope.unwrap({ body: {}, headers: { "ce-specversion": "1.0", "ce-id": "1" } }));
    expect(partial.message).toContain("ce-type");
    expect(partial.message).toContain("ce-source");
  });
});

describe("defineEnvelope", () => {
  const sevenBit = defineEnvelope({
    name: "seven-bit",
    wrap: (message) => ({ body: { id: message.id ?? "generated", p: message.payload }, headers: { "x-envelope": "seven-bit" } }),
    unwrap: (delivery) => {
      const body = delivery.body as { id?: string; p?: unknown } | undefined;
      if (body === undefined || typeof body !== "object" || !("p" in body)) {
        throw new EnvelopeError("seven-bit", "a body with 'p'", delivery);
      }
      return { payload: body.p, ...(body.id !== undefined ? { id: body.id } : {}) };
    },
  });

  it("returns the envelope it is given, so a team's own is used like the shipped ones", () => {
    expect(sevenBit.name).toBe("seven-bit");
    expect(sevenBit.unwrap(sevenBit.wrap({ payload: { a: 1 }, id: "x" }))).toEqual({ payload: { a: 1 }, id: "x" });
  });

  it("lets a team's own unwrap raise AM4509 the same way", () => {
    const error = caught(() => sevenBit.unwrap({ body: { other: 1 } }));
    expect(error.message).toBe("AM4509: the delivery is not a seven-bit message: expected a body with 'p', found an object with the keys other.");
  });

  it("refuses a definition that is not an envelope", () => {
    expect(() => defineEnvelope({ name: "", wrap: sevenBit.wrap, unwrap: sevenBit.unwrap })).toThrow(/name/);
    expect(() => defineEnvelope({ name: "x" } as unknown as Envelope)).toThrow(/wrap/);
  });
});

describe("context: what a layer carries besides the payload and the attributes", () => {
  const structured = cloudEvents.structured({ type: "com.example.default", source: "/shop", subject: "product-1" });
  const binary = cloudEvents.binary({ type: "com.example.default", source: "/shop", subject: "product-1" });
  const push = pubsubPush({ subscription: SUBSCRIPTION });

  for (const [name, envelope] of [
    ["cloudEvents.structured", structured],
    ["cloudEvents.binary", binary],
  ] as const) {
    describe(name, () => {
      it("gives the event's context attributes back under the cloudevents key", () => {
        const delivery = envelope.wrap({
          payload: { id: 7 },
          attributes: { tenant: "acme" },
          id: "e-1",
          time: "2018-04-05T17:31:00Z",
        });
        const read = envelope.unwrap(delivery);
        expect(read.context).toEqual({
          cloudevents: {
            specversion: "1.0",
            id: "e-1",
            type: "com.example.default",
            source: "/shop",
            subject: "product-1",
            time: "2018-04-05T17:31:00Z",
            datacontenttype: "application/json",
          },
        });
        expect(read.attributes).toEqual({ tenant: "acme" });
      });

      it("takes the type, source, subject and content type of one message from its context", () => {
        const message: Message = {
          payload: "<product/>",
          id: "e-2",
          time: "2018-04-05T17:31:00Z",
          context: {
            cloudevents: { type: "com.example.product.deleted", source: "/other", subject: "product-2", datacontenttype: "text/xml", dataschema: "https://example.test/product.xsd" },
          },
        };
        const read = envelope.unwrap(envelope.wrap(message));
        expect(read.context?.cloudevents).toMatchObject({
          type: "com.example.product.deleted",
          source: "/other",
          subject: "product-2",
          datacontenttype: "text/xml",
          dataschema: "https://example.test/product.xsd",
        });
        expect(read.payload).toBe("<product/>");
      });

      it("keeps the context of a message that is read, written again and read again", () => {
        const first = envelope.unwrap(envelope.wrap({ payload: { a: 1 }, id: "e-3", time: "2018-04-05T17:31:00Z", context: { cloudevents: { type: "t.one", source: "/one" } } }));
        const second = envelope.unwrap(envelope.wrap(first));
        expect(second).toEqual(first);
      });
    });
  }

  it("reads the specification's structured example: type, source and the rest of its context", () => {
    const golden = {
      specversion: "1.0",
      type: "com.example.someevent",
      source: "/mycontext",
      id: "A234-1234-1234",
      time: "2018-04-05T17:31:00Z",
      datacontenttype: "text/xml",
      data: '<much wow="xml"/>',
    };
    expect(structured.unwrap({ body: golden }).context).toEqual({
      cloudevents: {
        specversion: "1.0",
        id: "A234-1234-1234",
        type: "com.example.someevent",
        source: "/mycontext",
        time: "2018-04-05T17:31:00Z",
        datacontenttype: "text/xml",
      },
    });
  });

  it("decodes a binary event's percent-encoded context values", () => {
    const delivery = binary.wrap({ payload: "x", id: "e-4", time: "2018-04-05T17:31:00Z", context: { cloudevents: { source: "/my context/é" } } });
    expect(delivery.headers?.["ce-source"]).toBe("/my%20context/%C3%A9");
    expect(binary.unwrap(delivery).context?.cloudevents).toMatchObject({ source: "/my context/é" });
  });

  it("pubsubPush gives the subscription, the message id and the publish time back under the pubsub key", () => {
    const read = push.unwrap(push.wrap({ payload: HELLO, id: "2070443601311540", time: PUBLISH_TIME }));
    expect(read.context).toEqual({
      pubsub: { subscription: SUBSCRIPTION, messageId: "2070443601311540", publishTime: PUBLISH_TIME },
    });
  });

  it("pubsubPush reads the subscription, the ordering key and the ack id of what it is given, and writes one from the context", () => {
    const body = { ackId: "ack-1", message: { data: base64("x"), messageId: "1", publishTime: PUBLISH_TIME, orderingKey: "k" }, deliveryAttempt: 3 };
    expect(push.unwrap({ body }).context).toEqual({
      pubsub: { messageId: "1", publishTime: PUBLISH_TIME, orderingKey: "k", ackId: "ack-1", deliveryAttempt: 3 },
    });
    const other = push.wrap({ payload: "x", id: "1", time: PUBLISH_TIME, context: { pubsub: { subscription: "projects/p/subscriptions/other", orderingKey: "k2" } } });
    expect(other.body).toMatchObject({ subscription: "projects/p/subscriptions/other", message: { orderingKey: "k2" } });
  });

  it("nested layers keep both: a Pub/Sub push in a CloudEvent has the cloudevents and the pubsub context", () => {
    const read = eventarc.unwrap(eventarc.wrap({ payload: HELLO, id: "2070443601311540", time: PUBLISH_TIME }));
    expect(read.context).toEqual({
      cloudevents: {
        specversion: "1.0",
        id: "2070443601311540",
        type: "google.cloud.pubsub.topic.v1.messagePublished",
        source: "//pubsub.googleapis.com/projects/myproject/topics/product-events",
        time: PUBLISH_TIME,
        datacontenttype: "application/json; charset=utf-8",
      },
      pubsub: { subscription: SUBSCRIPTION, messageId: "2070443601311540", publishTime: PUBLISH_TIME },
    });
  });

  it("a Debezium change in a Pub/Sub push in a CloudEvent keeps both layers' context, and the change is the payload", () => {
    const three = nest(eventarc, debezium());
    const read = three.unwrap(three.wrap({ payload: change, id: "42", time: PUBLISH_TIME }));
    expect(read.payload).toEqual(change);
    expect(Object.keys(read.context ?? {}).sort()).toEqual(["cloudevents", "pubsub"]);
    expect(read.context?.cloudevents?.type).toBe("google.cloud.pubsub.topic.v1.messagePublished");
  });

  it("a message's context reaches every layer on wrap, so one message sets the event type of the nested CloudEvent", () => {
    const delivery = eventarc.wrap({
      payload: HELLO,
      id: "1",
      time: PUBLISH_TIME,
      context: { cloudevents: { type: "google.cloud.pubsub.topic.v1.other" }, pubsub: { subscription: "projects/p/subscriptions/s2" } },
    });
    expect(delivery.headers?.["ce-type"]).toBe("google.cloud.pubsub.topic.v1.other");
    expect((delivery.body as { subscription: string }).subscription).toBe("projects/p/subscriptions/s2");
  });

  it("ignores context it does not own, and a context value that is not text", () => {
    const delivery = structured.wrap({ payload: 1, id: "1", time: PUBLISH_TIME, context: { somethingelse: { type: "x" }, cloudevents: { type: 5 } } });
    expect((delivery.body as { type: string }).type).toBe("com.example.default");
  });

  it("a layer with nothing to say reads without a context", () => {
    expect(debezium().unwrap(debezium().wrap({ payload: change })).context).toBeUndefined();
  });
});
