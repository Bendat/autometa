import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { cloudEvents, defineEnvelope, pubsubPush, type Message } from "../../envelopes";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";
import { runFeature } from "./run-feature";

/*
 * Sending and checking "the message" inside an envelope from a step (D-169, D-170): the body on the wire is the
 * envelope's, and a check reads inside it again.
 */

const envelope = pubsubPush({ subscription: "projects/shop-project/subscriptions/catalogue" });

const base64 = (value: unknown): string => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64");

interface Sent {
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
  readonly message: HTTPRequest<unknown>["message"];
}

interface Answer {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly data?: unknown;
}

const published = {
  receivedMessages: [
    {
      ackId: "ack-1",
      message: { data: base64({ type: "product.updated", product: { id: 7, name: "Lisboa" } }), attributes: { origin: "binlog", attempt: "2" }, messageId: "m-1" },
    },
    { ackId: "ack-2", message: { data: base64("plain words"), messageId: "m-2" } },
  ],
  other: { hello: "world" },
};

const ANSWERS: Readonly<Record<string, Answer>> = {
  "/pull": { data: published },
  "/event": {
    headers: {
      "content-type": "application/json",
      "ce-specversion": "1.0",
      "ce-id": "e-1",
      "ce-type": "com.example.product.updated",
      "ce-source": "/shop",
      "ce-tenant": "acme",
    },
    data: { id: 7, name: "Lisboa" },
  },
  "/refused": { status: 500, data: { error: "no" } },
};

let sent: Sent[] = [];

const transport: HTTPTransport = {
  async send<TRequest, TResponse>(
    request: HTTPRequest<TRequest>,
    _options: HTTPAdditionalOptions<Record<string, unknown>>
  ): Promise<HTTPTransportResponse<TResponse>> {
    sent.push({
      body: request.data,
      headers: Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), String(value)])),
      message: request.message,
    });
    const answer = ANSWERS[`/${request.route.join("/")}`] ?? {};
    const status = (answer.status ?? 200) as StatusCode;
    return { status, statusText: status < 300 ? "OK" : "Refused", headers: answer.headers ?? {}, data: (answer.data ?? {}) as TResponse };
  },
};

const suite = (use: readonly unknown[]): AnyNode =>
  defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://shop.test" }) };
    },
    use,
  } as never) as unknown as AnyNode;

const scenario = (...steps: string[]): string => `Feature: Messages\n  Scenario: messages\n${steps.map((step) => `    ${step}\n`).join("")}`;
const doc = (step: string, content: string): string => `${step}\n      """\n      ${content}\n      """`;
const table = (step: string, ...rows: (readonly string[])[]): string => `${step}\n${rows.map((row) => `      | ${row.join(" | ")} |`).join("\n")}`;

interface PushBody {
  readonly message: { readonly data: string; readonly attributes?: Record<string, string> };
  readonly subscription: string;
}
const pushed = (index = 0): PushBody => sent[index]?.body as PushBody;
const payloadOf = (index = 0): unknown => JSON.parse(Buffer.from(pushed(index).message.data, "base64").toString());

let payloadDir = "";
beforeAll(() => {
  const folder = mkdtempSync(join(tmpdir(), "message-steps-"));
  writeFileSync(join(folder, "change.json"), JSON.stringify({ op: "c", source: { pos: 100, ts_ms: 5 } }));
  payloadDir = folder;
});
afterAll(() => rmSync(payloadDir, { recursive: true, force: true }));

beforeEach(() => {
  resetRegistry();
  sent = [];
});

const technical = (extra: Parameters<typeof httpSteps.with>[0] = {}): AnyNode => suite([httpSteps.with({ envelope, payloadDir, ...extra })]);

describe("technical steps send the message in the pack's envelope", () => {
  it("wraps a doc string's payload when the request is sent, and records the readable message", async () => {
    const failures = await runFeature(technical(), scenario(doc("Given the message is:", '{ "id": 7, "note": "#null", "gone": "#notpresent" }'), "When I POST /products"));
    expect(failures).toEqual([]);
    expect(pushed().subscription).toBe("projects/shop-project/subscriptions/catalogue");
    expect(payloadOf()).toEqual({ id: 7, note: null });
    expect(sent[0]?.headers["content-type"]).toBe("application/json");
    expect(sent[0]?.message).toMatchObject({ envelope: "pubsub-push", payload: { id: 7, note: null } });
  });

  it("sends the file, and the file with the table's rows applied", async () => {
    const failures = await runFeature(
      technical(),
      scenario(
        'Given the message is the file "change.json"',
        "When I POST /products",
        table('Given the message is the file "change.json" with:', ["op", "u"], ["source.pos", "200"], ["source.ts_ms", "#notpresent"]),
        "When I POST /products"
      )
    );
    expect(failures).toEqual([]);
    expect(payloadOf(0)).toEqual({ op: "c", source: { pos: 100, ts_ms: 5 } });
    expect(payloadOf(1)).toEqual({ op: "u", source: { pos: 200 } });
  });

  it("sends the attributes beside the message, leaving out #notpresent", async () => {
    const failures = await runFeature(
      technical(),
      scenario(
        table("Given the message attributes are:", ["origin", "binlog"], ["event-type", "#(json(2))"], ["skipped", "#notpresent"]),
        doc("And the message is:", '{ "id": 7 }'),
        "When I POST /products"
      )
    );
    expect(failures).toEqual([]);
    expect(pushed().message.attributes).toEqual({ origin: "binlog", "event-type": "2" });
  });

  it("lets a header step win over the envelope's header, and does not carry the message to the next request", async () => {
    const failures = await runFeature(
      technical(),
      scenario(
        'Given the header "content-type" is "application/vnd.shop+json"',
        doc("And the message is:", '{ "id": 7 }'),
        "When I POST /products",
        "And I POST /products"
      )
    );
    expect(failures).toEqual([]);
    expect(sent[0]?.headers["content-type"]).toBe("application/vnd.shop+json");
    expect(sent[1]?.body).toBeUndefined();
    expect(sent[1]?.message).toBeUndefined();
  });

  it("writes a binary CloudEvent as headers and the payload as the body", async () => {
    const root = suite([httpSteps.with({ envelope: cloudEvents.binary({ type: "com.example.product.updated", source: "/shop" }) })]);
    const failures = await runFeature(root, scenario(doc("Given the message is:", '{ "id": 7 }'), "When I POST /products"));
    expect(failures).toEqual([]);
    expect(sent[0]?.body).toEqual({ id: 7 });
    expect(sent[0]?.headers["ce-type"]).toBe("com.example.product.updated");
  });

  it("is setup that must succeed when the request is a Given", async () => {
    const failures = await runFeature(technical(), scenario(doc("Given the message is:", '{ "id": 7 }'), "And POST /refused succeeded"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("received 500");
    expect(pushed().message.data).toBeDefined();
  });
});

describe("what a technical step refuses", () => {
  const plain = (): AnyNode => suite([httpSteps]);
  it.each([
    ["the message is:", doc("Given the message is:", "{}")],
    ["the message is the file {string}", 'Given the message is the file "change.json"'],
    ["the message is the file {string} with:", table('Given the message is the file "change.json" with:', ["op", "u"])],
    ["the message attributes are:", table("Given the message attributes are:", ["origin", "binlog"])],
    ["the message at {string} matches:", doc('Then the message at "a" matches:', "{}")],
    ["the response message contains:", doc("Then the response message contains:", "{}")],
    ["the message attributes at {string} contain:", table('Then the message attributes at "a" contain:', ["origin", "binlog"])],
  ])("is AM4508 without an envelope: %s", async (label, step) => {
    const failures = await runFeature(plain(), scenario("When I POST /pull", step));
    expect(failures[0]).toContain("AM4508");
    expect(failures[0]).toContain(`'${label}'`);
    expect(failures[0]).toContain("httpSteps.with({ envelope: ");
  });

  it.each([
    ["a body then a message", [doc("Given the request body is:", "{}"), doc("And the message is:", "{}")]],
    ["a message then a body", [doc("Given the message is:", "{}"), doc("And the request body is:", "{}")]],
    ["attributes then a body", [table("Given the message attributes are:", ["a", "b"]), 'And the request body is the file "change.json"']],
    ["a body then attributes", ['Given the request body is the file "change.json"', table("And the message attributes are:", ["a", "b"])]],
  ])("is AM4505 for %s", async (_label, steps) => {
    const failures = await runFeature(technical(), scenario(...steps, "When I POST /products"));
    expect(failures[0]).toContain("AM4505");
    expect(failures[0]).toContain("a request body or a message, not both");
    expect(sent).toEqual([]);
  });

  it("is AM4505 to send attributes with no message", async () => {
    const failures = await runFeature(technical(), scenario(table("Given the message attributes are:", ["a", "b"]), "When I POST /products"));
    expect(failures[0]).toContain("AM4505");
    expect(failures[0]).toContain("the message is:");
    expect(sent).toEqual([]);
  });

  it("is AM4501 for an envelope that is not one", () => {
    expect(() => httpSteps.with({ envelope: { name: "half" } as never })).toThrow(/"envelope" must be an envelope/);
  });
});

describe("technical steps read inside a message of a response", () => {
  const pull = (...steps: string[]): Promise<string[]> => runFeature(technical(), scenario("When I POST /pull", ...steps));

  it("matches and contains the payload at a path, by doc string and by table", async () => {
    const failures = await pull(
      doc('Then the message at "receivedMessages[0]" matches:', '{ "type": "product.updated", "product": { "id": "#number", "name": "Lisboa" } }'),
      table('And the message at "receivedMessages[0]" contains:', ["type", "product.updated"], ["product.name", "Lisboa"]),
      doc('And the message at "receivedMessages[1]" matches:', "plain words")
    );
    expect(failures).toEqual([]);
  });

  it("fails with the difference and the exchange", async () => {
    const [failure] = await pull(table('Then the message at "receivedMessages[0]" contains:', ["type", "product.created"]));
    expect(failure).toContain("message at \"receivedMessages[0]\" must contain expected values");
    expect(failure).toContain("product.created");
    expect(failure).toContain("POST https://shop.test/pull");
  });

  it("says there is nothing at a path, and what the body holds", async () => {
    const [failure] = await pull(doc('Then the message at "receivedMessages[5]" contains:', "{}"));
    expect(failure).toContain('there is no message at "receivedMessages[5]"');
    expect(failure).toContain("receivedMessages, other");
  });

  it("is AM4509 when the value there is not the envelope's shape", async () => {
    const [failure] = await pull(doc('Then the message at "other" contains:', "{}"));
    expect(failure).toContain("AM4509");
    expect(failure).toContain("pubsub-push");
    expect(failure).toContain("POST https://shop.test/pull");
  });

  it("refuses to compare a text payload with a JSON one", async () => {
    const [failure] = await pull(table('Then the message at "receivedMessages[1]" contains:', ["type", "x"]));
    expect(failure).toContain("the message payload is text, not JSON");
  });

  it("checks the attributes by their names as written, their values as text", async () => {
    const failures = await pull(
      table('Then the message attributes at "receivedMessages[0]" contain:', ["origin", "binlog"], ["attempt", "#(json(2))"], ["absent-one", "#notpresent"])
    );
    expect(failures).toEqual([]);
  });

  it("fails on an attribute that does not match", async () => {
    const [failure] = await pull(table('Then the message attributes at "receivedMessages[0]" contain:', ["origin", "snapshot"]));
    expect(failure).toContain("message attributes at \"receivedMessages[0]\" must contain expected values");
    expect(failure).toContain("snapshot");
  });

  it("reads the whole response as a message, headers included", async () => {
    const root = suite([httpSteps.with({ envelope: cloudEvents.binary({ type: "t", source: "/s" }) })]);
    const failures = await runFeature(
      root,
      scenario(
        "When I GET /event",
        doc("Then the response message matches:", '{ "id": 7, "name": "Lisboa" }'),
        table("And the response message contains:", ["name", "Lisboa"])
      )
    );
    expect(failures).toEqual([]);
  });
});

const orderPlaced = defineEnvelope<unknown>({
  name: "audit-record",
  wrap: (message: Message) => ({ body: { record: message.payload } }),
  unwrap: (delivery) => ({ payload: (delivery.body as { record: unknown }).record }),
});

describe("mapped steps", () => {
  const seen: unknown[] = [];
  const pack = () =>
    defineHttpSteps("changes", {
      responses: { change: "Product Change", pulled: "Pulled Events" },
      envelope,
      actions: {
        "a change arrives": {
          request: "POST /products",
          message: () => ({ op: "c", gone: undefined }),
          attributes: () => ({ origin: "binlog", attempt: 2, skipped: undefined }),
          storeAs: "change",
        },
        "a change of {word} arrives with:": {
          args: ["name"],
          request: "POST /products",
          message: { op: "u", name: "#(name)" },
          attributes: { origin: "#(name)" },
          storeAs: "change",
        },
        "an audit record arrives": { request: "POST /audit", envelope: orderPlaced, message: { id: 1 }, storeAs: "change" },
        "a change arrived and was refused": { keyword: "Given", request: "POST /refused", message: { id: 1 }, storeAs: "change" },
        "I pull the events": { request: "POST /pull", storeAs: "pulled" },
      },
      checks: {
        "the first event is the update": {
          response: "pulled",
          status: 200,
          message: { at: "receivedMessages[0]" },
          contains: { type: "product.updated" },
          check: (_res, ctx) => void seen.push(ctx.message),
        },
        "the first event is a creation": { response: "pulled", message: { at: "receivedMessages[0]" }, contains: { type: "product.created" } },
        "the answer is a message": { response: "pulled", message: true, contains: {} },
      },
    });
  const run = (...steps: string[]): Promise<string[]> => runFeature(suite([pack()]), scenario(...steps));

  beforeEach(() => {
    seen.length = 0;
  });

  it("wraps what `message` makes, with its attributes as text", async () => {
    expect(await run("When a change arrives")).toEqual([]);
    expect(payloadOf()).toEqual({ op: "c" });
    expect(pushed().message.attributes).toEqual({ origin: "binlog", attempt: "2" });
  });

  it("fills a message template's placeholders, and a step table fills the message", async () => {
    expect(await run(table("When a change of Lisboa arrives with:", ["price", "3"]))).toEqual([]);
    expect(payloadOf()).toEqual({ op: "u", name: "Lisboa", price: "3" });
    expect(pushed().message.attributes).toEqual({ origin: "Lisboa" });
  });

  it("takes an action's own envelope over the pack's", async () => {
    expect(await run("When an audit record arrives")).toEqual([]);
    expect(sent[0]?.body).toEqual({ record: { id: 1 } });
  });

  it("must succeed when it is a Given", async () => {
    const [failure] = await run("Given a change arrived and was refused");
    expect(failure).toContain("received 500");
  });

  it("checks the unwrapped payload and hands `check` the message", async () => {
    expect(await run("When I pull the events", "Then the first event is the update")).toEqual([]);
    expect(seen).toEqual([expect.objectContaining({ payload: expect.objectContaining({ type: "product.updated" }), attributes: { origin: "binlog", attempt: "2" } })]);
  });

  it("fails on the payload", async () => {
    const [failure] = await run("When I pull the events", "Then the first event is a creation");
    expect(failure).toContain("message at \"receivedMessages[0]\" must contain expected values");
  });

  it("fails on a response that is no message", async () => {
    const [wrongShape] = await run("When I pull the events", "Then the answer is a message");
    expect(wrongShape).toContain("AM4509");
  });
});

describe("what a mapping refuses", () => {
  const define = (action: Record<string, unknown>, config: Record<string, unknown> = { envelope }) => () =>
    defineHttpSteps("changes", {
      responses: { change: "Product Change" },
      ...config,
      actions: { "a change arrives": { request: "POST /products", storeAs: "change", ...action } },
    } as never);

  it.each([
    ["a body and a message", { body: {}, message: {} }, /"body".*"message"/],
    ["attributes with no message", { attributes: {} }, /"attributes".*"message"/],
    ["an envelope with no message", { envelope }, /"envelope".*"message"/],
    ["an envelope that is not one", { envelope: {}, message: {} }, /"envelope"/],
    ["a message beside call", { request: undefined, call: () => undefined, message: {} }, /"message" belongs to a request/],
  ])("is AM4501 for %s", (_label, action, text) => {
    expect(define(action)).toThrow(text);
  });

  it("is AM4501 for a message with no envelope in reach", () => {
    expect(define({ message: {} }, {})).toThrow(/no envelope.*envelope: pubsubPush/s);
  });

  it("is AM4501 for a config envelope that is not one", () => {
    expect(define({}, { envelope: "pubsub" })).toThrow(/"envelope"/);
  });

  const check = (definition: Record<string, unknown>, config: Record<string, unknown> = { envelope }) => () =>
    defineHttpSteps("changes", {
      responses: { change: "Product Change" },
      ...config,
      checks: { "it is applied": { response: "change", ...definition } },
    } as never);

  it.each([
    ["no envelope on the config", { message: true, contains: {} }, {}, /no envelope/],
    ["nothing that reads the message", { message: true, status: 200 }, { envelope }, /"message".*"matches", "contains" and "check"/],
    ["a message that is neither true nor at", { message: "yes", contains: {} }, { envelope }, /"message" must be true or \{ at/],
    ["an unknown key in message", { message: { att: "a" }, contains: {} }, { envelope }, /Did you mean "at"/],
    ["an empty path", { message: { at: "" }, contains: {} }, { envelope }, /"message" must be true or \{ at/],
  ])("is AM4501 for a check with %s", (_label, definition, config, text) => {
    expect(check(definition, config)).toThrow(text);
  });
});
