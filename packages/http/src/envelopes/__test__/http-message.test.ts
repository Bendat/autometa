import { describe, expect, it } from "vitest";
import { createFetchTransport, type FetchRequestOptions } from "../../fetch-transport";
import { HTTP } from "../../http";
import type { HTTPPlugin } from "../../plugins";
import { cloudEvents, debezium, nest, pubsubPush } from "../index";

/** A client on the real fetch transport with a fake `fetch`, which keeps what it was asked to send. */
function sending() {
  const calls: Array<{ url: string; init: FetchRequestOptions }> = [];
  const requests: unknown[] = [];
  const spy: HTTPPlugin = {
    name: "spy",
    onRequest: (context) => {
      requests.push((context.request as { message?: unknown }).message);
    },
  };
  const transport = createFetchTransport(async (url, init) => {
    calls.push({ url, init: init ?? {} });
    return { status: 204, statusText: "No Content", headers: { forEach: () => undefined }, text: async () => "" };
  });
  return { http: HTTP.create({ transport, baseUrl: "https://example.test", plugins: [spy] }), calls, requests };
}

const when = "2024-05-01T10:00:00.000Z";

describe("HTTP.message(envelope, message)", () => {
  it("sends the Pub/Sub push body as JSON, with the envelope's headers", async () => {
    const { http, calls } = sending();
    const envelope = pubsubPush({ subscription: "projects/p/subscriptions/catalogue" });
    await http.route("products").message(envelope, { payload: { op: "u" }, id: "1", time: when }).post();
    const body = JSON.parse(String(calls[0]?.init.body)) as { message: { data: string }; subscription: string };
    expect(body.subscription).toBe("projects/p/subscriptions/catalogue");
    expect(JSON.parse(Buffer.from(body.message.data, "base64").toString("utf8"))).toEqual({ op: "u" });
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json" });
    expect(calls[0]?.url).toBe("https://example.test/products");
  });

  it("sends a structured CloudEvent under its own content type", async () => {
    const { http, calls } = sending();
    const envelope = cloudEvents.structured({ type: "product.updated", source: "/shop" });
    await http.route("events").message(envelope, { payload: { id: 1 }, id: "e-1", time: when }).post();
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/cloudevents+json" });
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({ specversion: "1.0", id: "e-1", data: { id: 1 } });
  });

  it("sends a binary CloudEvent: the ce- headers, and the payload as the body", async () => {
    const { http, calls } = sending();
    const envelope = cloudEvents.binary({ type: "product.updated", source: "/shop" });
    await http.route("events").message(envelope, { payload: { id: 1 }, id: "e-1", time: when }).post();
    expect(calls[0]?.init.headers).toMatchObject({ "ce-id": "e-1", "ce-type": "product.updated", "content-type": "application/json" });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ id: 1 });
  });

  it("sends a text payload as it is, and bytes as bytes", async () => {
    const { http, calls } = sending();
    const envelope = cloudEvents.binary({ type: "t", source: "/s" });
    await http.message(envelope, { payload: "plain", id: "1", time: when }).post();
    expect(new TextDecoder().decode(calls[0]?.init.body as Uint8Array)).toBe("plain");
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "text/plain" });
    const bytes = new Uint8Array([0xff, 0x00]);
    await http.message(envelope, { payload: bytes, id: "1", time: when }).post();
    expect(calls[1]?.init.body).toStrictEqual(bytes);
  });

  it("leaves the client it was called on alone", async () => {
    const { http, calls } = sending();
    const envelope = cloudEvents.binary({ type: "t", source: "/s" });
    http.message(envelope, { payload: { a: 1 }, id: "1", time: when });
    await http.route("plain").post();
    expect(calls[0]?.init.body).toBeUndefined();
    expect(Object.keys(calls[0]?.init.headers ?? {})).not.toContain("ce-id");
  });

  it("puts the readable message on the request, with the id and the time that were sent", async () => {
    const { http, calls, requests } = sending();
    const envelope = pubsubPush({ subscription: "projects/p/subscriptions/catalogue" });
    await http.message(envelope, { payload: { op: "u" }, attributes: { k: "v" } }).post();
    const recorded = requests[0] as { envelope: string; payload: unknown; attributes: unknown; id: string; time: string };
    expect(recorded).toMatchObject({ envelope: "pubsub-push", payload: { op: "u" }, attributes: { k: "v" } });
    const body = JSON.parse(String(calls[0]?.init.body)) as { message: { messageId: string; publishTime: string } };
    expect(recorded.id).toBe(body.message.messageId);
    expect(recorded.time).toBe(body.message.publishTime);
  });

  it("forgets the message when a later .data(...) or .raw(...) replaces the body", async () => {
    const { http, requests } = sending();
    const envelope = pubsubPush({ subscription: "projects/p/subscriptions/catalogue" });
    await http.message(envelope, { payload: 1 }).data({ other: true }).post();
    await http.message(envelope, { payload: 1 }).raw("x").post();
    expect(requests).toEqual([undefined, undefined]);
  });

  it("lets a header set after it win, as for any request", async () => {
    const { http, calls } = sending();
    const envelope = pubsubPush({ subscription: "projects/p/subscriptions/catalogue" });
    await http.message(envelope, { payload: 1 }).header("content-type", "application/json; charset=utf-8").post();
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json; charset=utf-8" });
  });

  it("sends a Debezium change inside a Pub/Sub push, and records the change as the readable message", async () => {
    const { http, calls, requests } = sending();
    const envelope = nest(pubsubPush({ subscription: "projects/p/subscriptions/catalogue" }), debezium());
    const change = { op: "c", after: { id: 1 }, source: { table: "products" }, ts_ms: 5 };
    await http.route("products").message(envelope, { payload: change, id: "7", time: when }).post();
    const body = JSON.parse(String(calls[0]?.init.body)) as { message: { data: string } };
    expect(JSON.parse(Buffer.from(body.message.data, "base64").toString("utf8"))).toEqual({ ...change, before: null });
    expect(requests[0]).toMatchObject({ envelope: "pubsub-push > debezium", payload: change, id: "7", time: when });
  });

  it("sends a JSON null body as the text null, with the envelope's content type, and no body only when there is none", async () => {
    const { http, calls } = sending();
    const envelope = cloudEvents.binary({ type: "t", source: "/s" });
    await http.message(envelope, { payload: null, id: "1", time: when }).post();
    expect(new TextDecoder().decode(calls[0]?.init.body as Uint8Array)).toBe("null");
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json", "ce-id": "1" });
    await http.message(envelope, { payload: undefined, id: "1", time: when }).post();
    expect(calls[1]?.init.body).toBeUndefined();
  });

  it("sends a null body as JSON even when the envelope gave no content type", async () => {
    const { http, calls } = sending();
    const bare = { name: "bare", wrap: () => ({ body: null }), unwrap: () => ({ payload: null }) };
    await http.message(bare, { payload: null }).post();
    expect(new TextDecoder().decode(calls[0]?.init.body as Uint8Array)).toBe("null");
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json" });
  });

  const asText = (body: unknown) => (typeof body === "string" ? body : new TextDecoder().decode(body as Uint8Array));
  const delivering = (body: unknown, headers?: Record<string, string>) => ({
    name: "fixed",
    wrap: () => ({ body, ...(headers !== undefined ? { headers } : {}) }),
    unwrap: () => ({ payload: body }),
  });

  it.each([
    ["null", null, "null"],
    ["true", true, "true"],
    ["false", false, "false"],
    ["0", 0, "0"],
    ["a number", 12.5, "12.5"],
    ["an object", { a: [1, { b: null }] }, '{"a":[1,{"b":null}]}'],
    ["an array", [1, "two", null], '[1,"two",null]'],
  ])("sends %s, which the envelope means as JSON, as JSON text under application/json", async (_label, body, text) => {
    const { http, calls } = sending();
    await http.message(delivering(body), { payload: null }).post();
    expect(asText(calls[0]?.init.body)).toBe(text);
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json" });
  });

  it.each([
    ["true", true],
    ["0", 0],
    ["an object", { a: 1 }],
  ])("keeps the content type the delivery set for %s", async (_label, body) => {
    const { http, calls } = sending();
    await http.message(delivering(body, { "Content-Type": "application/vnd.product+json" }), { payload: null }).post();
    expect(calls[0]?.init.headers).toMatchObject({ "Content-Type": "application/vnd.product+json" });
    expect(Object.keys(calls[0]?.init.headers ?? {}).filter((name) => name.toLowerCase() === "content-type")).toHaveLength(1);
  });

  it("sends a string as the text it is, and bytes under the type the delivery gave them", async () => {
    const { http, calls } = sending();
    await http.message(delivering("plain text"), { payload: null }).post();
    expect(asText(calls[0]?.init.body)).toBe("plain text");
    const bytes = new Uint8Array([0xff, 0x00]);
    await http.message(delivering(bytes, { "content-type": "application/octet-stream" }), { payload: null }).post();
    expect(calls[1]?.init.body).toStrictEqual(bytes);
    expect(calls[1]?.init.headers).toMatchObject({ "content-type": "application/octet-stream" });
    await http.message(delivering(bytes), { payload: null }).post();
    expect(Object.keys(calls[2]?.init.headers ?? {}).map((name) => name.toLowerCase())).not.toContain("content-type");
  });
});
