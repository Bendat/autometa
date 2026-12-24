import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { computeAsyncApiCoverage, type Observation } from "../src/compute";
import type { MessageRecord } from "../src/record";
import { MessageRecorder } from "../src/record";
import { cafe, fakeRun } from "./helpers";

let run: ReturnType<typeof fakeRun>;
beforeEach(() => {
  run = fakeRun();
});
afterEach(() => run.clear());

/** Three scenarios of a made-up cafe, recorded through the real recorder, as a stream would carry them. */
async function cafeRun(): Promise<Observation[]> {
  const model = cafe();
  const recorder = new MessageRecorder(model, { name: "cafe-orders" });
  const inbox = recorder.inbox();
  const scenarios: Record<string, { name: string; uri: string }> = {
    p1: { name: "A customer orders and is told it is ready", uri: "features/orders/order.feature" },
    p2: { name: "An order is cancelled when the oat milk runs out", uri: "features/orders/cancel.feature" },
    p3: { name: "Kitchen tickets go to the right station", uri: "features/kitchen/tickets.feature" },
  };
  const status = (id: string, type: string, payload: object) => ({ protocol: "kafka", destination: `cafe.17.orders.${id}.status`, headers: { type }, payload });

  await run.step("p1", "a", "a customer orders a flat white", () =>
    recorder.recordSent({ protocol: "kafka", destination: "cafe.17.orders.requested", headers: { correlationId: "c-1" }, payload: { items: [{ sku: "flat-white", quantity: 1 }] } })
  );
  inbox.deliver({ protocol: "kafka", destination: "cafe.17.orders.placed", headers: { correlationId: "c-1" }, payload: { orderId: "o-1", total: 3.4 } });
  await run.step("p1", "b", "the order is confirmed", () => inbox.take(), "Then ");
  inbox.deliver(status("o-1", "order.ready", { orderId: "o-1", readyAtt: "t" }));
  await run.step("p1", "c", "the customer is told it is ready", () => inbox.take(), "Then ");

  await run.step("p2", "a", "the cafe runs out of oat milk", () =>
    recorder.recordSent({ protocol: "kafka", destination: "cafe.17.orders.placed", payload: { orderId: "o-2", total: 3 } }), "Given "
  );
  inbox.deliver(status("o-2", "order.cancelled", { orderId: "o-2", reason: "out-of-stock" }));
  await run.step("p2", "b", "the order is cancelled", () => inbox.take(), "Then ");

  inbox.deliver({ protocol: "amqp", amqp: { exchange: "kitchen", routingKey: "kitchen.tickets", queue: "autometa-1" }, payload: { orderId: "o-3", station: "bar" } });
  await run.step("p3", "a", "a ticket reaches the bar", () => inbox.take(), "Then ");
  await run.step("p3", "b", "a tip is shared", () => recorder.recordSent({ protocol: "kafka", destination: "cafe.17.tips", payload: { amount: 1 } }));

  // The stream would name each attachment's scenario through testCaseStarted → testCase → pickle; here the
  // fake run's step ids are unique per pickle by order.
  const order = ["p1", "p1", "p1", "p2", "p2", "p3", "p3"];
  return run.attached.map((entry, index) => ({ record: entry.record as unknown as MessageRecord, scenario: scenarios[order[index]!] }));
}

describe("AsyncAPI coverage from recorded messages", () => {
  it("measures channels, operations in their declared direction, and messages, with the payload checks beside them", async () => {
    const observations = await cafeRun();
    const doc = computeAsyncApiCoverage(cafe(), "cafe-orders", observations);
    if (process.env.EVIDENCE) {
      mkdirSync(new URL("../evidence/", import.meta.url), { recursive: true });
      writeFileSync(new URL("../evidence/cafe-orders.asyncapi-coverage.json", import.meta.url), `${JSON.stringify(doc, null, 2)}\n`);
    }
    expect(doc.kind).toBe("asyncapi");
    expect(doc.inputs).toEqual({ records: 7, scenarios: 3, sent: 3, received: 4 });
    // orderRequests, orderPlaced (reply + the undeclared send), orderStatus, kitchenTickets; not refunds or menuChanges
    expect(doc.measures.channels).toEqual({ covered: 4, total: 6, percent: 66.7 });
    // receiveOrder (with its reply), sendStatus, sendTicket; not announceOrder, receiveRefund, announceMenu
    expect(doc.measures.operations).toEqual({ covered: 3, total: 6, percent: 50 });
    expect(doc.measures.messages).toEqual({ covered: 5, total: 8, percent: 62.5 });
    expect(doc.measures.payloads).toEqual({ checked: 5, valid: 4, notChecked: 0 });
    const states = Object.fromEntries(doc.channels.flatMap((c) => c.operations.map((o) => [o.id, o.state])));
    expect(states).toEqual({
      receiveOrder: "full",
      announceOrder: "not-exercised",
      sendStatus: "full",
      receiveRefund: "not-exercised",
      sendTicket: "full",
      announceMenu: "not-exercised",
    });
  });

  it("finds an undeclared channel, a direction the spec does not declare, and a payload that does not fit", async () => {
    const doc = computeAsyncApiCoverage(cafe(), "cafe-orders", await cafeRun());
    const kinds = doc.findings.map((f) => f.kind).sort();
    expect(kinds).toEqual(["invalid-payload", "undeclared-channel", "undeclared-direction"]);
    expect(doc.findings.find((f) => f.kind === "invalid-payload")).toMatchObject({
      channelId: "orderStatus",
      messageId: "orderReady",
      issues: [{ path: "/", keyword: "required", property: "readyAt", count: 1 }],
      scenarios: [{ name: "A customer orders and is told it is ready" }],
      steps: ["Then the customer is told it is ready"],
    });
    expect(doc.findings.find((f) => f.kind === "undeclared-direction")).toMatchObject({ channelId: "orderPlaced", action: "receive", steps: ["Given the cafe runs out of oat milk"] });
    expect(doc.findings.find((f) => f.kind === "undeclared-channel")).toMatchObject({ direction: "sent", protocol: "kafka", destination: "cafe.17.tips" });
  });

  it("never mixes records made against another version of the spec", async () => {
    const observations = await cafeRun();
    const older = observations.map((o, i) => (i === 0 ? { ...o, record: { ...o.record, specHash: "sha256:older" } } : o));
    const doc = computeAsyncApiCoverage(cafe(), "cafe-orders", older);
    expect(doc.skipped).toEqual({ otherSpecs: 1, withoutSpec: 0 });
    expect(doc.inputs.records).toBe(6);
  });
});
