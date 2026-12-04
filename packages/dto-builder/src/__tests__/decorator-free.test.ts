import { describe, expect, it } from "vitest";
import { DtoBuilder } from "../index";

/**
 * `forClass` takes defaults as plain options too, so a class never needs a
 * decorator. This is the path for projects that cannot enable decorators.
 */
describe("decorator-free forClass", () => {
  class Order {
    id = "";
    quantity = 0;
    notes: string[] = [];
    createdAt?: Date;
  }

  const orders = DtoBuilder.forClass(Order, {
    defaults: {
      id: () => "order-1",
      quantity: 1,
      notes: () => [],
      createdAt: () => new Date(0),
    },
  });

  it("builds class instances from option defaults", () => {
    const order = orders.defaultSync();

    expect(order).toBeInstanceOf(Order);
    expect(order).toMatchObject({ id: "order-1", quantity: 1, notes: [] });
    expect(order.createdAt?.getTime()).toBe(0);
  });

  it("composes with extend()", () => {
    const bulk = orders.extend({ defaults: { quantity: 100 } });

    expect(bulk.create().notes((n) => n.append("fragile")).buildSync()).toMatchObject({
      quantity: 100,
      notes: ["fragile"],
    });
  });
});
