import { ensure, is } from "@autometa/assertions";
import { describe, expect, it } from "vitest";

import type { HTTPRequest } from "../../http-request";
import { clientMaskLayers, maskingFor } from "../../masking";
import { maskBodyFields } from "../../masked/redaction";
import {
  hiddenHeaders,
  hiddenValues,
  maskedCheckFailure,
  maskedComparison,
  maskedHeaderComparison,
  scrub,
} from "../masked-comparison";

const TOKEN = "tok-received-4f9a2c";
const masking = maskingFor({
  masking: clientMaskLayers({ fields: ["**.token", "**.pin"], headers: ["x-session-id"] }),
} as unknown as HTTPRequest<unknown>);

const thrownBy = (check: () => void): unknown => {
  try {
    check();
  } catch (error) {
    return error;
  }
  throw new Error("the check passed");
};

const compared = (actual: unknown, expected: unknown): string => {
  const error = thrownBy(() => ensure(actual).toEqual(expected));
  return maskedComparison(error, () => ({ matcher: "toEqual", actual, shown: maskBodyFields(actual, masking), expected }), masking);
};

const readableBody = (body: unknown) => ({
  target: body,
  actual: body,
  shown: maskBodyFields(body, masking),
  kind: "body" as const,
  masking,
});

const custom = (body: unknown, check: () => void): string =>
  maskedCheckFailure(thrownBy(check), () => ({ readable: [readableBody(body)], headers: [] }), masking);

describe("a comparison written again with its masked places hidden", () => {
  it("is as the matcher wrote it when no mask touches either side", () => {
    const error = thrownBy(() => ensure({ id: 7 }).toEqual({ id: 8 })) as Error;
    const body = { id: 7 };
    expect(maskedComparison(error, () => ({ matcher: "toEqual", actual: body, shown: body, expected: { id: 8 } }), masking)).toBe(error.message);
  });

  it("keeps the words of a failure that compared nothing", () => {
    const comparison = { matcher: "toEqual", actual: 1, shown: 1, expected: 2 } as const;
    expect(maskedComparison(new Error("not JSON"), () => comparison, masking)).toBe("not JSON");
    expect(maskedComparison("no such cup", () => comparison, masking)).toBe("no such cup");
    expect(maskedHeaderComparison("no such cup", "x-session-id", "a", "b", masking)).toBe("no such cup");
  });

  it("hides the expected items of a list that holds masked fields", () => {
    const shown = compared({ items: [{ token: TOKEN, id: 1 }] }, { items: is.arrayContaining([is.objectContaining({ token: "guess", id: 2 })]) });
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain("guess");
    expect(shown).toContain('"id": 2');
  });

  it("keeps the words of a marker that fits where a rebuilt value is equal", () => {
    const body = { id: 7, tags: ["a"] };
    const expected = { id: 8, tags: is.any(Array) };
    const error = thrownBy(() => ensure(body).toEqual(expected));
    const rebuilt = structuredClone(body);
    expect(maskedComparison(error, () => ({ matcher: "toEqual", actual: body, shown: rebuilt, expected }), masking)).toContain("Any<Array>");
  });

  it("names the place of a masked field in a list", () => {
    const shown = compared({ items: [{ token: TOKEN }] }, { items: [{ token: "guess" }] });
    expect(shown).toContain("a masked field differs: $.items[0].token");
    expect(shown).not.toContain("guess");
  });

  it("keeps a marker that says only what kind of value a masked field should be", () => {
    const shown = compared({ token: TOKEN }, { token: is.any(Number) });
    expect(shown).toContain("Any<Number>");
    expect(shown).toContain("‹masked›");
    expect(shown).not.toContain(TOKEN);
  });

  it("hides a marker that quotes a text, and survives one that throws", () => {
    expect(compared({ token: TOKEN }, { token: is.stringContaining("guess") })).not.toContain("guess");
    const moody = {
      asymmetricMatch: (value: unknown): boolean => {
        if (value === "‹masked›") throw new Error("never seen this");
        return false;
      },
      toString: () => "Moody",
    };
    expect(compared({ token: TOKEN }, { token: moody })).not.toContain(TOKEN);
  });

  it("hides a masked header from a marker, and keeps a marker that fits out of the diff", () => {
    const header = (expected: unknown): string =>
      maskedHeaderComparison(
        thrownBy(() => ensure({ value: TOKEN, id: 1 }).toEqual({ value: expected, id: 2 })),
        "x-session-id",
        TOKEN,
        expected,
        masking
      );
    expect(header(is.stringContaining("guess"))).not.toContain("guess");
    expect(header(is.stringContaining("4f9a"))).not.toContain("4f9a");
    expect(header(is.any(Number))).toContain("Any<Number>");
    expect(header(is.any(Number))).not.toContain(TOKEN);
  });
});

describe("a comparison that cannot be written again", () => {
  const circle = (from: Record<string, unknown>): Record<string, unknown> => {
    const made = { ...from };
    made["again"] = made;
    return made;
  };

  it("is the matcher's own where the expected value is circular and no mask matches", () => {
    const body = { id: 7 };
    const expected = circle({ id: 8 });
    const error = thrownBy(() => ensure(body).toEqual(expected)) as Error;
    expect(compared(body, expected)).toBe(error.message);
  });

  it.each([
    ["an object", (inner: unknown) => inner],
    ["objectContaining", (inner: unknown) => is.objectContaining(inner as object)],
    ["arrayContaining", (inner: unknown) => is.arrayContaining([inner])],
  ])("hides what a mask names in a circle through %s", (_what, wrap) => {
    const sample: Record<string, unknown> = { token: "guess" };
    sample["again"] = wrap(sample);
    const shown = compared({ token: TOKEN }, wrap(sample));
    expect(shown).not.toContain("guess");
    expect(shown).not.toContain(TOKEN);
    expect(shown).toContain("[Circular]");
  });

  it("finds what is hidden in a circular value", () => {
    const given = circle({ token: TOKEN });
    const shown = circle({ token: "‹masked›" });
    expect(hiddenValues(given, shown)).toEqual([{ path: "$.token", value: TOKEN }]);
    expect(hiddenValues({ all: given }, { all: "‹masked›" })).toEqual([{ path: "$.all.token", value: TOKEN }]);
  });

  it("is the failure as it was where the masked values cannot even be gathered", () => {
    const error = thrownBy(() => ensure({ id: 7 }).toEqual({ id: 8 })) as Error;
    const broken = (): never => {
      throw new Error("kaboom");
    };
    expect(maskedComparison(error, broken, masking)).toBe(error.message);
    expect(maskedCheckFailure(error, broken, masking)).toBe(error.message);
  });

  it("is the matcher's own, less what is hidden, where a marker throws on the masked side", () => {
    const touchy = {
      asymmetricMatch: (value: unknown): boolean => {
        if ((value as { token?: unknown }).token === "‹masked›") throw new Error("kaboom");
        return false;
      },
      toString: () => "Touchy",
    };
    const shown = compared({ order: { token: TOKEN } }, { order: touchy });
    expect(shown).toContain("ensure(received).toEqual(expected)");
    expect(shown).not.toContain("kaboom");
    expect(shown).not.toContain(TOKEN);
  });
});

describe("what a mask hides of a value", () => {
  it("is found part by part, inside lists, numbers and base64 data", () => {
    const data = Buffer.from(JSON.stringify({ pin: 4242 })).toString("base64");
    const body = { id: 1, list: [{ token: TOKEN }], data, token: { pin: 99887, more: ["deep-value"] } };
    expect(hiddenValues(body, maskBodyFields(body, masking))).toEqual([
      { path: "$.list[0].token", value: TOKEN },
      { path: "$.data.pin", value: 4242 },
      { path: "$.token.pin", value: 99887 },
      { path: "$.token.more[0]", value: "deep-value" },
    ]);
  });

  it("is found in a body of JSON text", () => {
    const body = JSON.stringify({ token: TOKEN, id: 1 });
    expect(hiddenValues(body, maskBodyFields(body, masking))).toEqual([{ path: "$.token", value: TOKEN }]);
  });

  it("is the parts of a header that does not show as it is", () => {
    const found = hiddenHeaders({ authorization: `Bearer ${TOKEN}`, "x-shop": "north", "x-count": 2 }, masking);
    expect(found.map(({ value }) => value)).toEqual([`Bearer ${TOKEN}`, TOKEN]);
  });

  it("is taken out of any words, as written, quoted or a line at a time", () => {
    const values = [
      { path: "$.a", value: 'say "hello"' },
      { path: "$.b", value: "first line\nsecond line" },
      { path: "$.c", value: 4242 },
      { path: "$.d", value: 7 },
      { path: "$.e", value: "ok" },
    ];
    expect(scrub('got "say \\"hello\\"" and', values)).toBe('got "‹masked›" and');
    expect(scrub("+ second line", values)).toBe("+ ‹masked›");
    expect(scrub("4242, 14242 and 7 ok", values)).toBe("‹masked›, 14242 and 7 ok");
    expect(scrub("it was 4242. Not 4242.5", values)).toBe("it was ‹masked›. Not 4242.5");
    expect(scrub("\u001b[32mnothing\u001b[39m", values)).toBe("\u001b[32mnothing\u001b[39m");
    expect(scrub("\u001b[32mfirst \u001b[39mline", values)).toBe("‹masked›");
  });
});

describe("a failed custom check", () => {
  const body = { id: 7, pin: 4, list: [{ token: TOKEN }], plain: { id: 1 } };

  it("keeps its own words when nothing of the exchange is masked", () => {
    const plain = { id: 7 };
    const error = thrownBy(() => ensure(plain.id).toBe(8)) as Error;
    expect(maskedCheckFailure(error, () => ({ readable: [readableBody(plain)], headers: [] }), masking)).toBe(error.message);
  });

  it("says a masked value was compared when the check is negated", () => {
    const shown = custom(body, () => ensure(body.list[0]?.token).not.toBe(TOKEN));
    expect(shown).toContain("a masked field was compared: $.list[0].token");
    expect(shown).not.toContain(TOKEN);
  });

  it("quotes no masked number, however short", () => {
    expect(custom(body, () => ensure(body.pin).toBe(5))).toContain("a masked field differs: $.pin");
  });

  it("names the masked fields of a part of the body that another matcher compared", () => {
    const shown = custom(body, () => ensure(body.list).toBeNull());
    expect(shown).toContain("a masked field was compared: $.list[0].token");
    expect(shown).not.toContain(TOKEN);
  });

  it("writes the comparison of a part of the body again", () => {
    const shown = custom(body, () => ensure(body.list[0]).toStrictEqual({ token: "guess", id: 1 }));
    expect(shown).toContain('"token": "‹masked›"');
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain("guess");
  });

  it("leaves a comparison of a part with nothing masked as it was", () => {
    const shown = custom(body, () => ensure(body.plain).toEqual({ id: 2 }));
    expect(shown).toContain('Received: {"id": 1}');
  });

  it("takes a masked value out of a value it did not find", () => {
    const shown = custom(body, () => ensure(body.list.map((item) => item.token)).toEqual([]));
    expect(shown).not.toContain(TOKEN);
  });
});
