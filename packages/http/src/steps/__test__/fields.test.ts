import { describe, expect, it } from "vitest";
import { getPathValue, parsePath, resolveFieldPath, setPathValue, toCamelCase } from "../fields";

describe("steps field path mapping & safe traversal", () => {
  it("converts human phrases to camelCase while preserving camelCase and explicit paths", () => {
    expect(toCamelCase("discount percentage")).toBe("discountPercentage");
    expect(toCamelCase("Order ID")).toBe("orderId");
    expect(toCamelCase("BAD_REQUEST")).toBe("badRequest");
    expect(toCamelCase("shipping-address")).toBe("shippingAddress");
    expect(toCamelCase("firstName")).toBe("firstName");
    expect(toCamelCase("items[0].name")).toBe("items[0].name");
  });

  it("resolves explicit field overrides before falling back to toCamelCase", () => {
    const fields = { drink: "items[0].name", "Unit Price": "pricing.unitCents" };
    expect(resolveFieldPath("drink", fields)).toBe("items[0].name");
    expect(resolveFieldPath("unit price", fields)).toBe("pricing.unitCents");
    expect(resolveFieldPath("order notes", fields)).toBe("orderNotes");
  });

  it("parses dot and bracket segments and performs case-insensitive lookup inside headers", () => {
    expect(parsePath("items[0].meta['x-tag']")).toEqual(["items", 0, "meta", "x-tag"]);
    const resp = {
      status: 201,
      headers: { location: "/orders/ord_1", "content-type": "application/json" },
      data: { items: [{ name: "Flat White" }] },
    };
    expect(getPathValue(resp, "data.items[0].name")).toEqual({ found: true, value: "Flat White" });
    expect(getPathValue(resp, "headers.Location")).toEqual({ found: true, value: "/orders/ord_1" });
    expect(getPathValue(resp, "headers['Content-Type']")).toEqual({ found: true, value: "application/json" });
    expect(getPathValue(resp, "data.missing.deep")).toEqual({ found: false, value: undefined });
  });

  it("writes values immutably and refuses prototype-pollution keys", () => {
    const original = { items: [{ name: "Latte" }] };
    const updated = setPathValue(original, "items[0].shots", 2) as typeof original & { items: { shots?: number }[] };
    expect(updated.items[0]).toEqual({ name: "Latte", shots: 2 });
    expect((original.items[0] as { shots?: number }).shots).toBeUndefined();

    expect(() => setPathValue({}, "__proto__.polluted", true)).toThrowError(/AM4501/);
    expect(() => setPathValue({}, "constructor.prototype", true)).toThrowError(/AM4501/);
    expect(setPathValue(undefined, "a.b", 1)).toEqual({ a: { b: 1 } });
    expect(setPathValue(undefined, "[0].x", 2)).toEqual([{ x: 2 }]);
    expect(getPathValue(null, "a")).toEqual({ found: false, value: undefined });
    expect(getPathValue({ a: 1 }, "")).toEqual({ found: true, value: { a: 1 } });
    expect(parsePath("")).toEqual([]);
  });
});
