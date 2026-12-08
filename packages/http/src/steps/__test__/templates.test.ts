import { describe, expect, it } from "vitest";
import { HTTPResponseBuilder } from "../../http-response";
import { HTTPRequest } from "../../http-request";
import { resolveTemplate, validateTemplatePlaceholders, type TemplateRuntimeContext } from "../templates";

describe("steps #(...) templates", () => {
  it("validates placeholders eagerly with AM4502 and collects env keys", () => {
    const res = validateTemplatePlaceholders(
      {
        drink: "#(drink)",
        secret: "#(env.ADMIN_TOKEN)",
        id: "#(uuid)",
        ticket: "#(order.data.ticket)",
      },
      {
        stepLabel: "I place an order",
        argNames: new Set(["drink"]),
        responseKeys: new Set(["order"]),
      }
    );
    expect(res.envKeys).toEqual(["ADMIN_TOKEN"]);

    expect(() =>
      validateTemplatePlaceholders(
        { drink: "#(drnk)" },
        { stepLabel: "I place an order", argNames: new Set(["drink"]), responseKeys: new Set(["order"]) }
      )
    ).toThrowError(/AM4502.*Did you mean "drink"/);

    expect(() =>
      validateTemplatePlaceholders(
        { x: "#(env)" },
        { stepLabel: "step", argNames: new Set(), responseKeys: new Set() }
      )
    ).toThrowError(/AM4502/);
  });

  it("resolves whole-string typed values, embedded strings, escaped literals, and built-ins", () => {
    const response = HTTPResponseBuilder.create()
      .status(201)
      .statusText("Created")
      .headers({ location: "/orders/ord_42" })
      .request(new HTTPRequest({ method: "POST" }))
      .data({ ticket: "ord_42", count: 3, active: true })
      .build();

    const ctx: TemplateRuntimeContext = {
      args: { prefix: "cafe", qty: 2 },
      hasTable: true,
      table: { size: "12oz" },
      hasDocString: true,
      docString: { nested: "doc" },
      env: { API_TOKEN: "sec-val" },
      stepLabel: "I look up the order",
      getResponse: (key) => (key === "order" ? { response, phrase: "Place Order", stepText: 'When I place an order' } : undefined),
    };

    const resolved = resolveTemplate(
      {
        count: "#(order.data.count)",
        active: "#(order.data.active)",
        qty: "#(qty)",
        embedded: "#(prefix)-#(order.data.ticket)",
        location: "#(order.headers.Location)",
        escaped: "\\#(notAPlaceholder)",
        tableCopy: "#(table)",
        docField: "#(docString.nested)",
        token: "#(env.API_TOKEN)",
        id: "#(uuid)",
        ts: "#(now)",
      },
      ctx
    ) as Record<string, unknown>;

    expect(resolved["count"]).toBe(3);
    expect(resolved["active"]).toBe(true);
    expect(resolved["qty"]).toBe(2);
    expect(resolved["embedded"]).toBe("cafe-ord_42");
    expect(resolved["location"]).toBe("/orders/ord_42");
    expect(resolved["escaped"]).toBe("#(notAPlaceholder)");
    expect(resolved["tableCopy"]).toEqual({ size: "12oz" });
    expect(resolved["docField"]).toBe("doc");
    expect(resolved["token"]).toBe("sec-val");
    expect(resolved["id"]).toMatch(/^[0-9a-f-]{36}$/i);
    expect(typeof resolved["ts"]).toBe("string");
  });

  it("fails with AM4503 naming response phrase, status, and action step when a runtime response field is missing", () => {
    const failedResponse = HTTPResponseBuilder.create()
      .status(409)
      .statusText("Conflict")
      .data({ error: "OUT_OF_STOCK" })
      .build();

    const ctx: TemplateRuntimeContext = {
      args: {},
      hasTable: false,
      hasDocString: false,
      env: {},
      stepLabel: "I look up the order",
      getResponse: (key) =>
        key === "order"
          ? { response: failedResponse, phrase: "Place Order", stepText: 'When I place an order for "Flat White"' }
          : undefined,
    };

    expect(() => resolveTemplate("#(order.data.ticket)", ctx)).toThrowError(
      /AM4503: order\.data\.ticket is missing: the 'Place Order' exchange returned 409 \(made by "When I place an order for "Flat White""\)/
    );
  });

  it("validates and interpolates adjacent placeholders without consuming neighbors", () => {
    const validated = validateTemplatePlaceholders(
      {
        pair: "#(a)#(b)",
        triple: "#(a)#(b)#(c)",
        escapedFirst: "\\#(a)#(b)",
        escapedSecond: "#(a)\\#(b)",
      },
      {
        stepLabel: "I combine values",
        argNames: new Set(["a", "b", "c"]),
        responseKeys: new Set(),
      }
    );
    expect(validated.envKeys).toEqual([]);

    expect(() =>
      validateTemplatePlaceholders(
        { broken: "#(a)#(missingSecond)" },
        { stepLabel: "I combine values", argNames: new Set(["a"]), responseKeys: new Set() }
      )
    ).toThrowError(/AM4502.*missingSecond/);

    const resolved = resolveTemplate(
      {
        pair: "#(a)#(b)",
        triple: "#(a)#(b)#(c)",
        escapedFirst: "\\#(a)#(b)",
        escapedSecond: "#(a)\\#(b)",
        items: ["#(a)", "#(b)"],
      },
      {
        args: { a: "first", b: "second", c: { n: 3 } },
        hasTable: false,
        hasDocString: false,
        env: {},
        stepLabel: "I combine values",
        getResponse: () => undefined,
      }
    );
    expect(resolved).toEqual({
      pair: "firstsecond",
      triple: 'firstsecond{"n":3}',
      escapedFirst: "#(a)second",
      escapedSecond: "first#(b)",
      items: ["first", "second"],
    });
  });

  it("reports clear errors for empty placeholders, built-in paths, and missing runtime sources", () => {
    expect(() =>
      validateTemplatePlaceholders("#()", { stepLabel: "s", argNames: new Set(), responseKeys: new Set() })
    ).toThrowError(/AM4502/);
    expect(() =>
      validateTemplatePlaceholders("#(uuid.extra)", { stepLabel: "s", argNames: new Set(), responseKeys: new Set() })
    ).toThrowError(/AM4502/);

    const missingCtx: TemplateRuntimeContext = {
      args: { obj: { ok: true } },
      hasTable: false,
      hasDocString: false,
      env: {},
      stepLabel: "s",
      getResponse: () => undefined,
    };
    expect(() => resolveTemplate("#(table)", missingCtx)).toThrowError(/AM4505/);
    expect(() => resolveTemplate("#(docString)", missingCtx)).toThrowError(/AM4505/);
    expect(() => resolveTemplate("#(env.MISSING)", missingCtx)).toThrowError(/AM4503/);
    expect(() => resolveTemplate("#(obj.missing)", missingCtx)).toThrowError(/AM4503/);

    const emptyTableAndDocCtx: TemplateRuntimeContext = {
      args: {},
      hasTable: true,
      table: { a: 1 },
      hasDocString: true,
      docString: { b: 2 },
      env: {},
      stepLabel: "s",
      getResponse: () => undefined,
    };
    expect(() => resolveTemplate("#(table.missing)", emptyTableAndDocCtx)).toThrowError(/AM4503/);
    expect(() => resolveTemplate("#(docString.missing)", emptyTableAndDocCtx)).toThrowError(/AM4503/);
    expect(resolveTemplate("#(docString)", emptyTableAndDocCtx)).toEqual({ b: 2 });
  });
});
