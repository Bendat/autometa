import { describe, expect, it } from "vitest";
import { applyTableToBody, parseStepTable } from "../tables";

describe("steps data table conversion and merging", () => {
  it("keeps untyped cells as strings and converts typed columns strictly", () => {
    const parsed = parseStepTable(
      [
        ["size", "12oz"],
        ["shots", "2"],
        ["iced", "false"],
        ["price", "4.5"],
        ["meta", '{"decaf":true}'],
        ["drink", "Flat White"],
      ],
      {
        stepLabel: "I place an order",
        fields: { drink: "name" },
        config: {
          types: {
            shots: "int",
            iced: "boolean",
            price: "float",
            meta: "json",
          },
        },
      }
    );

    expect(parsed).toEqual({
      size: "12oz",
      shots: 2,
      iced: false,
      price: 4.5,
      meta: { decaf: true },
      name: "Flat White",
    });

    // Rejects invalid integer cell with AM4505 (no guessing)
    expect(() =>
      parseStepTable([["shots", "two"]], {
        stepLabel: "I place an order",
        config: { types: { shots: "int" } },
      })
    ).toThrowError(/AM4505.*column "shots" expects int, got "two"/);
  });

  it("parses header rows tables and custom parameterTypes", () => {
    const rows = parseStepTable(
      [
        ["drink", "quantity"],
        ["latte", "2"],
        ["espresso", "1"],
      ],
      {
        stepLabel: "I order items",
        config: {
          shape: "rows",
          types: { drink: "drink", quantity: "int" },
        },
        parameterTypes: [
          {
            name: "drink",
            regexp: [/(latte|espresso)/],
            transformer: (val: string) => val.toUpperCase(),
          },
        ],
      }
    );

    expect(rows).toEqual([
      { drink: "LATTE", quantity: 2 },
      { drink: "ESPRESSO", quantity: 1 },
    ]);

    expect(() =>
      parseStepTable(
        [
          ["drink"],
          ["tea"],
        ],
        {
          stepLabel: "I order items",
          config: { shape: "rows", types: { drink: "drink" } },
          parameterTypes: [{ name: "drink", regexp: [/(latte|espresso)/], transformer: (v) => v }],
        }
      )
    ).toThrowError(/AM4505/);
  });

  it("deep-merges parsed tables into nested fills targets immutably", () => {
    const base = { items: [{ name: "Flat White", size: "12oz" }] };
    const merged = applyTableToBody(base, { shots: 2 }, "items[0]");
    expect(merged).toEqual({ items: [{ name: "Flat White", size: "12oz", shots: 2 }] });
    expect((base.items[0] as { shots?: number }).shots).toBeUndefined();
  });
});
