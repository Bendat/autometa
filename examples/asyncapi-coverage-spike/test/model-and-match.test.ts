import { describe, expect, it } from "vitest";

import { AsyncApiMatcher, compileAddress } from "../src/match";
import { readAsyncApi } from "../src/model";
import { cafe, loyalty } from "./helpers";

describe("one model from 2.x and 3.x", () => {
  it("reads a 3.0 document's channels, operations in the application's own words, replies and addressless channels", () => {
    const model = cafe();
    expect(model.major).toBe(3);
    expect(model.channels.map((c) => [c.id, c.address, c.protocols])).toEqual([
      ["orderRequests", "cafe.{cafeId}.orders.requested", ["kafka"]],
      ["orderPlaced", "cafe.{cafeId}.orders.placed", ["kafka"]],
      ["orderStatus", "cafe.{cafeId}.orders.{orderId}.status", ["kafka"]],
      ["refunds", "cafe.{cafeId}.refunds", ["kafka"]],
      ["kitchenTickets", "kitchen.tickets", ["amqp"]],
      ["menuChanges", null, ["kafka"]],
    ]);
    const receive = model.operations.find((o) => o.id === "receiveOrder");
    expect(receive).toMatchObject({ action: "receive", channelId: "orderRequests", messageIds: ["placeOrder"] });
    expect(receive?.reply).toEqual({ channelId: "orderPlaced", messageIds: ["orderPlaced"] });
    expect(model.operations.find((o) => o.id === "sendStatus")?.messageIds).toEqual(["orderReady", "orderCancelled"]);
  });

  it("keeps a payload in another schema format out of checking, and says which format", () => {
    const menu = cafe().channels.find((c) => c.id === "menuChanges")?.messages[0];
    expect(menu?.payload).toBeUndefined();
    expect(menu?.otherSchemaFormat).toBe("application/vnd.apache.avro;version=1.9.0");
  });

  it("turns a 2.x document's publish and subscribe around: publish is what the application receives", () => {
    const model = loyalty();
    expect(model.major).toBe(2);
    expect(model.operations.map((o) => [o.id, o.action, o.channelId, o.messageIds])).toEqual([
      ["recordVisit", "receive", "loyalty/visits", ["visitRecorded"]],
      ["pointsChanged", "send", "loyalty/{memberId}/points", ["pointsEarned", "pointsSpent"]],
    ]);
  });
});

describe("addresses", () => {
  it("never lets a parameter cross a separator the template uses", () => {
    const { pattern } = compileAddress("cafe.{cafeId}.orders.placed");
    expect(pattern.test("cafe.17.orders.placed")).toBe(true);
    expect(pattern.test("cafe.17.annex.orders.placed")).toBe(false);
    expect(compileAddress("loyalty/{memberId}/points").pattern.test("loyalty/m.1/points")).toBe(true);
  });

  it("holds a parameter to its enum when it has one", () => {
    const { pattern } = compileAddress("cafe.{cafeId}.menu", new Map([["cafeId", ["north", "south"]]]));
    expect(pattern.test("cafe.north.menu")).toBe(true);
    expect(pattern.test("cafe.east.menu")).toBe(false);
  });
});

describe("matching a message to a channel, an operation and a message", () => {
  const matcher = new AsyncApiMatcher(cafe());

  it("credits the application's receive for a message the suite sends, and checks the payload", () => {
    const match = matcher.match({
      direction: "sent",
      protocol: "kafka",
      destination: "cafe.17.orders.requested",
      headers: { correlationId: "c-1" },
      payload: { items: [{ sku: "flat-white", quantity: 2 }] },
    });
    expect(match).toMatchObject({
      match: "matched",
      channelId: "orderRequests",
      address: "cafe.{cafeId}.orders.requested",
      action: "receive",
      operationIds: ["receiveOrder"],
      messageId: "placeOrder",
      payload: { checked: true, valid: true, issues: [] },
      correlationId: { location: "$message.header#/correlationId", present: true },
    });
  });

  it("finds a direction the spec does not declare: the suite sends where the application only sends", () => {
    const match = matcher.match({ direction: "sent", protocol: "kafka", destination: "cafe.17.orders.placed", payload: { orderId: "o-1", total: 4 } });
    expect(match).toMatchObject({ match: "undeclared-direction", channelId: "orderPlaced", action: "receive" });
  });

  it("reads the same message the other way round when the document describes the suite's side", () => {
    const client = new AsyncApiMatcher(cafe(), { perspective: "client" });
    const match = client.match({ direction: "sent", protocol: "kafka", destination: "cafe.17.orders.placed", payload: { orderId: "o-1", total: 4 } });
    expect(match).toMatchObject({ match: "matched", action: "send", operationIds: ["announceOrder"] });
  });

  it("tells two messages of one channel apart by a header the schemas fix", () => {
    const match = matcher.match({
      direction: "received",
      protocol: "kafka",
      destination: "cafe.17.orders.o-9.status",
      headers: { type: "order.cancelled" },
      payload: { orderId: "o-9", reason: "out-of-stock" },
    });
    expect(match).toMatchObject({ match: "matched", operationIds: ["sendStatus"], messageId: "orderCancelled", payload: { valid: true } });
  });

  it("keeps the message the header named when its payload does not fit, and names the problem without values", () => {
    const match = matcher.match({
      direction: "received",
      protocol: "kafka",
      destination: "cafe.17.orders.o-9.status",
      headers: { type: "order.ready" },
      payload: { orderId: "o-9", readyAtt: "2026-12-24T09:00:00Z" },
    });
    expect(match).toMatchObject({ messageId: "orderReady", payload: { checked: true, valid: false } });
    expect(match.payload).toEqual({ checked: true, valid: false, issues: [{ path: "/", keyword: "required", property: "readyAt" }] });
    expect(JSON.stringify(match)).not.toContain("2026-12-24");
  });

  it("falls back to the payload when there is no header, and calls a message no schema fits unidentified", () => {
    const byPayload = matcher.match({ direction: "received", protocol: "kafka", destination: "cafe.17.orders.o-9.status", payload: { orderId: "o-9", readyAt: "x" } });
    expect(byPayload).toMatchObject({ match: "matched", messageId: "orderReady" });
    const neither = matcher.match({ direction: "received", protocol: "kafka", destination: "cafe.17.orders.o-9.status", payload: { orderId: "o-9" } });
    expect(neither).toMatchObject({ match: "unidentified-message", channelId: "orderStatus", ambiguous: { messages: ["orderReady", "orderCancelled"] } });
  });

  it("matches AMQP by exchange and routing key, whatever test queue the delivery came through", () => {
    const delivery = { direction: "received" as const, protocol: "amqp", payload: { orderId: "o-1", station: "bar" } };
    expect(matcher.match({ ...delivery, amqp: { exchange: "kitchen", routingKey: "kitchen.tickets", queue: "autometa-7f3" } })).toMatchObject({
      match: "matched",
      operationIds: ["sendTicket"],
    });
    expect(matcher.match({ ...delivery, amqp: { exchange: "bar", routingKey: "kitchen.tickets", queue: "autometa-7f3" } }).match).toBe("undeclared-channel");
  });

  it("only matches a channel on a server of the message's protocol", () => {
    const match = matcher.match({ direction: "sent", protocol: "mqtt", destination: "cafe.17.orders.requested", payload: { items: [{ sku: "a", quantity: 1 }] } });
    expect(match.match).toBe("undeclared-channel");
  });

  it("cannot match a destination to a channel with no address, says so, and takes a tagged message instead", () => {
    const untagged = matcher.match({ direction: "received", protocol: "kafka", destination: "cafe-17-menu", payload: {} });
    expect(untagged).toMatchObject({ match: "undeclared-channel", addressless: ["menuChanges"] });
    const tagged = matcher.match({ direction: "received", protocol: "kafka", destination: "cafe-17-menu", message: "MenuChanged", payload: {} });
    expect(tagged).toMatchObject({ match: "tagged", channelId: "menuChanges", operationIds: ["announceMenu"], payload: { checked: false, reason: "schema-format" } });
  });

  it("credits a reply only when the correlation id ties it to the request, and the plain operation otherwise", () => {
    const event = { direction: "received" as const, protocol: "kafka", destination: "cafe.17.orders.placed", payload: { orderId: "o-1", total: 3 } };
    expect(matcher.match(event)).toMatchObject({ operationIds: ["announceOrder"] });
    expect(matcher.match({ ...event, inReplyTo: "receiveOrder" })).toMatchObject({ operationIds: ["receiveOrder"], reply: true });
  });

  it("refuses a tagged message the operation does not declare", () => {
    const match = matcher.match({ direction: "received", protocol: "kafka", destination: "cafe.17.orders.o-1.status", message: "OrderPlaced", payload: {} });
    expect(match).toMatchObject({ match: "undeclared-message", channelId: "orderStatus" });
  });

  it("flags a tie between two templates equally specific, and takes the first", () => {
    const model = readAsyncApi({
      asyncapi: "3.0.0",
      info: { title: "tie", version: "1" },
      channels: {
        byCafe: { address: "cafe.{cafeId}.events", messages: { a: { payload: { type: "object" } } } },
        byRegion: { address: "cafe.{region}.events", messages: { b: { payload: { type: "object" } } } },
      },
      operations: {
        cafeEvents: { action: "send", channel: { $ref: "#/channels/byCafe" } },
        regionEvents: { action: "send", channel: { $ref: "#/channels/byRegion" } },
      },
    });
    const match = new AsyncApiMatcher(model).match({ direction: "received", protocol: "kafka", destination: "cafe.17.events", payload: {} });
    expect(match).toMatchObject({ channelId: "byCafe", ambiguous: { channels: ["byCafe", "byRegion"] } });
  });

  it("matches 2.x the same way, through the turned-around operations", () => {
    const two = new AsyncApiMatcher(loyalty());
    expect(two.match({ direction: "sent", protocol: "mqtt", destination: "loyalty/visits", payload: { memberId: "m-1", cafeId: "17" } })).toMatchObject({
      match: "matched",
      action: "receive",
      operationIds: ["recordVisit"],
      messageId: "visitRecorded",
    });
    expect(two.match({ direction: "received", protocol: "mqtt", destination: "loyalty/m-1/points", payload: { kind: "spent", points: 40 } })).toMatchObject({
      operationIds: ["pointsChanged"],
      messageId: "pointsSpent",
    });
  });
});
