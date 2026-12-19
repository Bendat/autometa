import { ensure } from "@autometa/assertions";
import { describe, expect, it } from "vitest";
import { absent, nullMarker } from "@autometa/gherkin";
import { compileExpectedTemplate, parseMarker, validateStaticMarkers } from "../markers";
import { parseStepTable, tableForMatchers } from "../tables";
import type { TemplateRuntimeContext } from "../templates";

const emptyTemplateCtx: TemplateRuntimeContext = {
  args: { literalHash: "#notAMarker", prefix: "ord" },
  hasTable: true,
  table: { id: "#uuid", kind: "order" },
  hasDocString: false,
  env: {},
  stepLabel: "check payload",
  getResponse: () => undefined,
};

describe("steps Karate fuzzy markers", () => {
  it("translates built-in markers and format matchers accurately", () => {
    const expected = compileExpectedTemplate(
      {
        id: "#uuid",
        email: "#email",
        link: "#url",
        meta: "#json",
        name: "#string",
        count: "#number",
        ok: "#boolean",
        tags: "#[] #string",
        pair: "#[2] #number",
        obj: "#object",
        arr: "#array",
        nullableStr: "##string",
        anythingNonNull: "#notnull",
        explicitNull: "#null",
        ignoredField: "#ignore",
        presentNull: "#present",
        absentField: "#notpresent",
        code: "#regex ^ord_\\d+$",
        escaped: "\\#hashtag",
        embeddedArg: "#(prefix)-42",
        literalFromArg: "#(literalHash)",
      },
      "matches",
      emptyTemplateCtx,
      { stepLabel: "check payload" }
    );

    ensure({
      id: "550e8400-e29b-41d4-a716-446655440000",
      email: "barista@example.test",
      link: "https://example.test/orders/1",
      meta: '{"a":1}',
      name: "Latte",
      count: 2,
      ok: true,
      tags: ["hot", "oat"],
      pair: [1, 2],
      obj: { nested: 1 },
      arr: [],
      nullableStr: null,
      anythingNonNull: 0,
      explicitNull: null,
      presentNull: null,
      code: "ord_12",
      escaped: "#hashtag",
      embeddedArg: "ord-42",
      literalFromArg: "#notAMarker",
    }).toEqual(expected);
  });

  it("ensures #object rejects null and arrays, and contains handles empty arrays properly", () => {
    const objMarker = parseMarker("#object", { stepLabel: "check" }) as { asymmetricMatch(v: unknown): boolean };
    expect(objMarker.asymmetricMatch({})).toBe(true);
    expect(objMarker.asymmetricMatch(null)).toBe(false);
    expect(objMarker.asymmetricMatch([])).toBe(false);
    expect(objMarker.asymmetricMatch("str")).toBe(false);

    const containsEmpty = compileExpectedTemplate({ items: [] }, "contains", emptyTemplateCtx, { stepLabel: "check" });
    ensure({ items: [1, 2], extra: true }).toEqual(containsEmpty);
    expect(() => ensure({ items: "not-an-array", extra: true }).toEqual(containsEmpty)).toThrow();
  });

  it("compiles #(table) markers recursively under contains and matches custom node matchers", () => {
    const compiled = compileExpectedTemplate("#(table)", "contains", emptyTemplateCtx, { stepLabel: "check" });
    ensure({ id: "550e8400-e29b-41d4-a716-446655440000", kind: "order", extra: "kept" }).toEqual(compiled);

    const staticCheck = validateStaticMarkers({ drink: "#toBeOnTheMenu" }, { stepLabel: "check" });
    expect(staticCheck.customMatchers).toEqual(["toBeOnTheMenu"]);

    const customExpected = compileExpectedTemplate(
      { drink: "#toBeOnTheMenu" },
      "matches",
      emptyTemplateCtx,
      {
        stepLabel: "check",
        nodeMatchers: {
          toBeOnTheMenu: { check: (actual: unknown) => ({ pass: actual === "latte" }) },
        },
      }
    );
    ensure({ drink: "latte" }).toEqual(customExpected);
    expect(() => ensure({ drink: "tea" }).toEqual(customExpected)).toThrow();
  });

  it("rejects #? predicates and unknown markers with AM4504", () => {
    expect(() => validateStaticMarkers({ price: "#? _ > 0" }, { stepLabel: "check" })).toThrowError(/AM4504.*defineMatcher/);
    expect(() =>
      parseMarker("#uid", { stepLabel: "check", nodeMatchers: {} })
    ).toThrowError(/AM4504.*Did you mean "#uuid"/);
    expect(() => parseMarker("#regex [unclosed", { stepLabel: "check" })).toThrowError(/AM4504/);
    expect(() =>
      validateStaticMarkers({ item: "#schema Order" }, { stepLabel: "check", schemas: {} })
    ).toThrowError(/AM4504/);

    const orderSchema = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (v: unknown) =>
          typeof v === "object" && v !== null && "id" in v ? { value: v } : { issues: [{ message: "missing id" }] },
      },
    };
    const withSchema = compileExpectedTemplate(
      { order: "#schema Order", arrAny: "#[]", optionalNull: "##number", missingOptional: "##string" },
      "matches",
      emptyTemplateCtx,
      { stepLabel: "check", schemas: { Order: orderSchema } }
    );
    ensure({ order: { id: 1 }, arrAny: ["a", 2], optionalNull: null }).toEqual(withSchema);
    expect(() => ensure({ order: {}, arrAny: [], optionalNull: null }).toEqual(withSchema)).toThrow();
  });
});

describe("escaped # in a check: one backslash is one level, as in a table cell", () => {
  it("takes one backslash off a run of backslashes before #", () => {
    expect(parseMarker("\\#null", { stepLabel: "check" })).toBe("#null");
    expect(parseMarker("\\\\#null", { stepLabel: "check" })).toBe("\\#null");
    expect(parseMarker("\\\\\\#notpresent", { stepLabel: "check" })).toBe("\\\\#notpresent");
  });

  it("compares a table text that looks like a marker as the text the cell said, at every level", () => {
    for (const text of ["#null", "\\#null", "\\\\#notpresent", "#notpresent"]) {
      const table = parseStepTable([["note", JSON.stringify(text)]], {
        stepLabel: "check",
        config: { types: { note: "json" } },
      });
      const expected = compileExpectedTemplate(tableForMatchers(table), "matches", emptyTemplateCtx, { stepLabel: "check" });
      expect(expected).toEqual({ note: text });
    }
  });
});

describe("a check's table: plain text for interpolation and functions, matcher words only for a matcher", () => {
  const checkCtx = (table: unknown): TemplateRuntimeContext => ({ ...emptyTemplateCtx, table });
  const tableOf = (rows: string[][]) =>
    parseStepTable(rows, { stepLabel: "check", config: { types: { meta: "json" } } });

  it("interpolates a quoted text that looks like a marker as the text, with no escape", () => {
    const ctx = checkCtx(tableOf([["meta", '"#null"']]));
    const expected = compileExpectedTemplate({ label: "prefix #(table.meta)" }, "matches", ctx, { stepLabel: "check" });
    expect(expected).toEqual({ label: "prefix #null" });
  });

  it("serialises the table for json(table) without the matchers' escape", () => {
    const ctx = checkCtx(tableOf([["meta", '"#null"']]));
    const expected = compileExpectedTemplate("#(json(table))", "matches", ctx, { stepLabel: "check" });
    expect(expected).toBe('{"meta":"#null"}');
  });

  it("compiles a whole table value with its marker cells as matchers, and a quoted text as the text", () => {
    const ctx = checkCtx(tableOf([["meta", '"#null"'], ["note", "#null"]]));
    const expected = compileExpectedTemplate({ meta: "#(table.meta)", note: "#(table.note)" }, "matches", ctx, {
      stepLabel: "check",
    }) as { meta: unknown; note: unknown };
    expect(expected.meta).toBe("#null");
    expect(expected.note).toBeNull();
  });
});

describe("a marker that reaches the compiler as a value", () => {
  it("compiles the null marker to null and absent to the #notpresent matcher", () => {
    expect(compileExpectedTemplate(nullMarker, "matches", emptyTemplateCtx, { stepLabel: "check" })).toBeNull();
    const notThere = compileExpectedTemplate({ extra: absent }, "matches", emptyTemplateCtx, { stepLabel: "check" });
    expect(notThere).toEqual(compileExpectedTemplate({ extra: "#notpresent" }, "matches", emptyTemplateCtx, { stepLabel: "check" }));
  });
});
