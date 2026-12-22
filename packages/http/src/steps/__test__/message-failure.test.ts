import { clearSecrets, registerSecrets } from "@autometa/env";
import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { cloudEvents, defineEnvelope, pubsubPush } from "../../envelopes";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";
import { runFeature } from "./run-feature";

/*
 * What a failed step shows of a message: the decoded message first, the wire body after it, and no secret in either,
 * whether the message was sent or was read from the response.
 */

const SECRET = "synthetic-secret-token-123";
const push = pubsubPush({ subscription: "projects/shop-project/subscriptions/catalogue" });
const base64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64");

/** An envelope whose data is not under a key the masking knows. */
const sealed = defineEnvelope({
  name: "sealed",
  wrap: (message) => ({ body: { sealed: base64(message.payload) } }),
  unwrap: (delivery) => ({ payload: JSON.parse(Buffer.from((delivery.body as { sealed: string }).sealed, "base64").toString()) }),
});

let answer: unknown = {};
let answerHeaders: Record<string, string> = {};
let status = 200;
let sent: HTTPRequest<unknown>[] = [];

const transport: HTTPTransport = {
  async send<TRequest, TResponse>(request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    sent.push(request);
    return { status: status as StatusCode, statusText: "OK", headers: { "content-type": "application/json", ...answerHeaders }, data: answer as TResponse };
  },
};

const suite = (use: readonly unknown[]): AnyNode =>
  defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://shop.test" }) };
    },
    use,
  } as never) as unknown as AnyNode;

const technical = (envelope = push): AnyNode => suite([httpSteps.with({ envelope })]);

const scenario = (...steps: string[]): string => `Feature: Messages\n  Scenario: messages\n${steps.map((step) => `    ${step}\n`).join("")}`;
const doc = (step: string, content: string): string => `${step}\n      """\n      ${content}\n      """`;

beforeEach(() => {
  resetRegistry();
  sent = [];
  answer = {};
  answerHeaders = {};
  status = 200;
  registerSecrets({ SHOP_TOKEN: SECRET });
});
afterEach(() => clearSecrets());

describe("a failed step after a message was sent", () => {
  it("shows the decoded message and its attributes before the wire body", async () => {
    const [failure = ""] = await runFeature(
      technical(),
      scenario(doc("Given the message is:", '{ "id": 7 }'), "When I POST /products", "Then the status is 201")
    );
    expect(failure).toContain('message (pubsub-push): {"id":7}');
    expect(failure).toContain(`wire body: ${JSON.stringify(sent[0]?.data)}`);
    expect(failure.indexOf('message (pubsub-push): {"id":7}')).toBeLessThan(failure.indexOf("wire body:"));
  });

  it("holds no secret from the data or the attributes", async () => {
    const [failure = ""] = await runFeature(
      technical(),
      scenario(
        `Given the message attributes are:\n      | auth | ${SECRET} |`,
        doc("And the message is:", `{ "token": "${SECRET}" }`),
        "When I POST /products",
        "Then the status is 201"
      )
    );
    expect(failure).toContain('message (pubsub-push): {"token":"‹SHOP_TOKEN›"}');
    expect(failure).toContain('attributes: {"auth":"‹SHOP_TOKEN›"}');
    expect(leaks(failure, SECRET)).toBe(false);
  });
});

describe("a failed check of a message in the response", () => {
  const published = (payload: unknown) => ({ receivedMessages: [{ ackId: "a", message: { data: base64(payload), attributes: { origin: "binlog" } } }] });

  it.each([
    ["payload", doc('Then the message at "receivedMessages[0]" matches:', '{ "id": 8 }')],
    ["attributes", 'Then the message attributes at "receivedMessages[0]" contain:\n      | origin | other |'],
  ])("shows the decoded message of the response when the %s differ", async (_what, check) => {
    answer = published({ id: 7, token: SECRET });
    const [failure = ""] = await runFeature(technical(), scenario("When I POST /pull", check));
    expect(failure).toContain('message (pubsub-push) at "receivedMessages[0]": {"id":7,"token":"‹SHOP_TOKEN›"}');
    expect(failure).toContain('attributes: {"origin":"binlog"}');
    expect(failure).toContain("wire body: ");
    expect(leaks(failure, SECRET)).toBe(false);
  });

  it("shows the whole response read as a message", async () => {
    answer = { message: { data: base64({ id: 7 }) }, subscription: "s" };
    const [failure = ""] = await runFeature(technical(), scenario("When I POST /pull", doc("Then the response message matches:", '{ "id": 8 }')));
    expect(failure).toContain('response message (pubsub-push): {"id":7}');
  });

  it("withholds a body whose envelope's data the masking cannot reach", async () => {
    answer = sealed.wrap({ payload: { token: SECRET } }).body;
    const [failure = ""] = await runFeature(technical(sealed), scenario("When I POST /pull", doc("Then the response message matches:", '{ "id": 8 }')));
    expect(failure).toContain('response message (sealed): {"token":"‹SHOP_TOKEN›"}');
    expect(failure).toContain("wire body: ‹withheld: it holds a masked value›");
    expect(leaks(failure, SECRET)).toBe(false);
  });

  it("shows what a mask of the wire hides in the response's message as masked", async () => {
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://shop.test", mask: { fields: ["message.data"] } }) };
      },
      use: [httpSteps.with({ envelope: push })],
    } as never) as unknown as AnyNode;
    answer = { message: { data: base64({ card: "4242424242" }) }, subscription: "s" };
    const [failure = ""] = await runFeature(root, scenario("When I POST /pull", doc("Then the response message matches:", '{ "id": 8 }'), "Then the status is 201"));
    expect(failure).toContain("response message (pubsub-push): ‹masked›");
  });

  it("shows the failure without a message when the value is not the envelope's", async () => {
    answer = { other: { hello: "world" } };
    const [failure = ""] = await runFeature(technical(), scenario("When I POST /pull", doc('Then the message at "other" matches:', "{}")));
    expect(failure).toContain("AM4509");
    expect(failure).not.toContain("wire body:");
  });

  const masking = (mask: object, envelope: Parameters<typeof suite>[0]): AnyNode =>
    defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://shop.test", mask }) };
      },
      use: envelope,
    } as never) as unknown as AnyNode;

  it.each([
    ["the response message", "Then the response message matches:", { message: { data: base64({ id: 7 }), attributes: { card: "4242424242" } } }, "message.attributes"],
    [
      "a message at a path",
      'Then the message at "receivedMessages[0]" matches:',
      { receivedMessages: [{ message: { data: base64({ id: 7 }), attributes: { card: "4242424242" } } }] },
      "receivedMessages.message.attributes",
    ],
  ])("masks the attributes a mask of the whole object takes away, in %s", async (_what, step, body, glob) => {
    answer = body;
    const root = masking({ fields: [glob] }, [httpSteps.with({ envelope: push })]);
    const [failure = ""] = await runFeature(root, scenario("When I POST /pull", doc(step, '{ "id": 8 }')));
    expect(failure).toContain('attributes: {"card":"‹masked›"}');
    expect(leaks(failure, "4242424242")).toBe(false);
  });

  it("masks an attribute of a binary CloudEvent response whose header a mask names", async () => {
    answerHeaders = { "ce-specversion": "1.0", "ce-id": "e-1", "ce-type": "t", "ce-source": "/s", "ce-session": "s-4242424242" };
    answer = { id: 7 };
    const root = masking({ headers: ["ce-session"] }, [httpSteps.with({ envelope: cloudEvents.binary({ type: "t", source: "/s" }) })]);
    const [failure = ""] = await runFeature(root, scenario("When I POST /event", doc("Then the response message matches:", '{ "id": 8 }')));
    expect(failure).toContain('response message (cloudevents-binary): {"id":7}');
    expect(failure).toContain('attributes: {"session":"‹masked›"}');
    expect(leaks(failure, "s-4242424242")).toBe(false);
  });

  it("shows it for a mapped check too", async () => {
    const pack = defineHttpSteps("catalogue", {
      responses: { pulled: "pull answer" },
      envelope: push,
      actions: { "messages are pulled": { request: "POST /pull", storeAs: "pulled" } },
      checks: { "the product was published": { response: "pulled", message: { at: "receivedMessages[0]" }, matches: { id: 8 } } },
    } as never);
    answer = published({ id: 7 });
    const [failure = ""] = await runFeature(suite([pack]), scenario("When messages are pulled", "Then the product was published"));
    expect(failure).toContain('message (pubsub-push) at "receivedMessages[0]": {"id":7}');
  });
});
