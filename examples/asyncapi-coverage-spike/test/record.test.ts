import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pubsubPush } from "@autometa/http/envelopes";

import { AsyncApiMatcher } from "../src/match";
import { readAsyncApi } from "../src/model";
import { MESSAGE_MEDIA_TYPE, MessageRecorder } from "../src/record";
import { cafe, fakeRun } from "./helpers";

/** A consumer library's callback fires on its own socket or timer, never inside the step that waits for it. */
const later = (ms: number, fn: () => void) => setTimeout(fn, ms);

let run: ReturnType<typeof fakeRun>;
beforeEach(() => {
  run = fakeRun();
});
afterEach(() => run.clear());

describe("recording what the suite sends", () => {
  it("attaches one record to the step that sent, with names and verdicts and no payload value", async () => {
    const recorder = new MessageRecorder(cafe(), { name: "cafe-orders" });
    await run.step("p1", "s1", "a customer orders two flat whites", () =>
      recorder.recordSent({
        protocol: "kafka",
        destination: "cafe.17.orders.requested",
        headers: { correlationId: "c-1", traceparent: "00-abc" },
        payload: { items: [{ sku: "flat-white", quantity: 2 }], note: "oat milk please" },
      })
    );
    expect(run.attached).toHaveLength(1);
    const [{ step, mediaType, record }] = run.attached as [(typeof run.attached)[number]];
    expect(step).toBe("s1");
    expect(mediaType).toBe(MESSAGE_MEDIA_TYPE);
    expect(record).toMatchObject({
      version: 1,
      direction: "sent",
      protocol: "kafka",
      spec: "cafe-orders",
      match: "matched",
      channelId: "orderRequests",
      address: "cafe.{cafeId}.orders.requested",
      operationIds: ["receiveOrder"],
      messageId: "placeOrder",
      headers: ["correlationId", "traceparent"],
      step: { id: "s1", keyword: "When", text: "a customer orders two flat whites" },
    });
    const text = JSON.stringify(record);
    for (const value of ["flat-white", "oat milk", "c-1", "00-abc", "cafe.17."]) expect(text).not.toContain(value);
  });

  it("records the destination of an undeclared channel, through the run's mask, so the finding can name it", async () => {
    const recorder = new MessageRecorder(cafe(), { name: "cafe-orders", mask: (t) => t.replace(/\d+/g, "‹n›") });
    await run.step("p1", "s1", "a tip is left", () => recorder.recordSent({ protocol: "kafka", destination: "cafe.17.tips", payload: {} }));
    expect(run.attached[0]?.record).toMatchObject({ match: "undeclared-channel", destination: "cafe.‹n›.tips" });
  });

  it("does nothing outside a run, and still answers the match", async () => {
    run.clear();
    const recorder = new MessageRecorder(cafe(), { name: "cafe-orders" });
    const match = await recorder.recordSent({ protocol: "kafka", destination: "cafe.17.orders.requested", payload: { items: [] } });
    expect(match).toMatchObject({ match: "matched", payload: { valid: false } });
    expect(run.attached).toHaveLength(0);
  });
});

describe("recording what the suite receives", () => {
  it("records a delivery on the step that takes it, though it arrived after an earlier step ended", async () => {
    const recorder = new MessageRecorder(cafe(), { name: "cafe-orders" });
    const inbox = recorder.inbox();
    await run.step("p1", "s1", "the barista marks the order ready", async () => {
      // the app answers after this step has ended
      later(20, () =>
        inbox.deliver({ protocol: "kafka", destination: "cafe.17.orders.o-1.status", headers: { type: "order.ready" }, payload: { orderId: "o-1", readyAt: "t" } })
      );
    });
    expect(run.attached).toHaveLength(0);
    const taken = await run.step("p1", "s2", "the customer is told the order is ready", () => inbox.take(() => true, { within: 500 }), "Then ");
    expect(taken.match).toMatchObject({ operationIds: ["sendStatus"], messageId: "orderReady" });
    expect(run.attached.map((a) => [a.step, a.record.direction, a.record.messageId])).toEqual([["s2", "received", "orderReady"]]);
    expect(run.attached[0]?.record.waitedMs).toBeGreaterThanOrEqual(0);
  });

  it("takes a delivery queued before the step asked, and leaves the rest unread, never as coverage", async () => {
    const recorder = new MessageRecorder(cafe(), { name: "cafe-orders" });
    const inbox = recorder.inbox();
    const status = (id: string) => ({ protocol: "kafka", destination: `cafe.17.orders.${id}.status`, headers: { type: "order.cancelled" }, payload: { orderId: id, reason: "closing" } });
    inbox.deliver(status("o-1"));
    inbox.deliver(status("o-2"));
    await run.step("p1", "s1", "order o-2 is cancelled", () => inbox.take((e) => (e.payload as { orderId: string }).orderId === "o-2"), "Then ");
    expect(run.attached).toHaveLength(1);
    expect(inbox.close()).toEqual({ delivered: 2, unread: 1 });
    expect(run.attached).toHaveLength(1);
  });

  it("fails the step when nothing fits within the time, and records nothing", async () => {
    const inbox = new MessageRecorder(cafe(), { name: "cafe-orders" }).inbox();
    await expect(run.step("p1", "s1", "a refund arrives", () => inbox.take(() => true, { within: 30 }))).rejects.toThrow(/within 30 ms/);
    expect(run.attached).toHaveLength(0);
  });

  it("credits a reply to the request it answers, by the correlation id the scenario sent, and only in that scenario", async () => {
    const recorder = new MessageRecorder(cafe(), { name: "cafe-orders" });
    const inbox = recorder.inbox();
    const placed = (correlationId: string) => ({ protocol: "kafka", destination: "cafe.17.orders.placed", headers: { correlationId }, payload: { orderId: "o-1", total: 3.2 } });
    await run.step("p1", "s1", "a customer orders", () =>
      recorder.recordSent({ protocol: "kafka", destination: "cafe.17.orders.requested", headers: { correlationId: "c-77" }, payload: { items: [{ sku: "tea", quantity: 1 }] } })
    );
    inbox.deliver(placed("c-77"));
    inbox.deliver(placed("c-78"));
    await run.step("p1", "s2", "the order is confirmed", () => inbox.take((e) => (e.headers as { correlationId: string }).correlationId === "c-77"), "Then ");
    await run.step("p2", "t1", "another cafe's order is announced", () => inbox.take(), "Then ");
    const received = run.attached.filter((a) => a.record.direction === "received").map((a) => [a.step, a.record.operationIds, a.record.reply ?? false]);
    expect(received).toEqual([
      ["s2", ["receiveOrder"], true],
      ["t1", ["announceOrder"], false],
    ]);
  });
});

describe("a push delivery over HTTP, read with the envelope the suite already has", () => {
  // The message travels on a Pub/Sub topic; the suite receives it through a push subscription to a test endpoint, or
  // sends one to the app's push endpoint. The envelope gives the subscription; config says which topic it is on.
  const model = readAsyncApi({
    asyncapi: "3.0.0",
    info: { title: "push", version: "1" },
    servers: { cloud: { host: "pubsub.test", protocol: "googlepubsub" } },
    channels: { stock: { address: "projects/{project}/topics/stock-levels", messages: { low: { payload: { type: "object", required: ["sku"] } } } } },
    operations: { receiveStock: { action: "receive", channel: { $ref: "#/channels/stock" } } },
  });
  const subscriptions: Record<string, string> = { "projects/cafe-test/subscriptions/stock-push": "projects/cafe-test/topics/stock-levels" };

  it("maps the envelope's subscription to its topic and matches it like any other message", () => {
    const push = pubsubPush({ subscription: "projects/cafe-test/subscriptions/stock-push" });
    const delivery = push.wrap({ payload: { sku: "oat-milk" }, attributes: { cafe: "17" } });
    const message = push.unwrap(delivery);
    const subscription = String(message.context?.pubsub?.subscription);
    const match = new AsyncApiMatcher(model).match({
      direction: "sent",
      protocol: "googlepubsub",
      destination: subscriptions[subscription],
      headers: message.attributes,
      payload: message.payload,
    });
    expect(match).toMatchObject({ match: "matched", operationIds: ["receiveStock"], payload: { valid: true } });
  });
});
