/**
 * Declarations the typed-table playbook shares: a hand-written Standard Schema (Autometa takes any
 * Standard Schema, and depends on no schema library), a registered table type and registered
 * doc-string types. Each `define*` call is a declaration of its own, at the top level of a module.
 */
import {
  defineDocStringType,
  defineTableType,
  type StandardSchemaV1,
} from "@autometa/autometa/gherkin";

export interface OrderPayload {
  readonly drink: string;
  readonly size: "S" | "M" | "L";
  readonly shots: number;
}

/** `{ "drink": "Latte", "size": "L", "shots": 1 }` as a Standard Schema. */
export const OrderPayloadSchema: StandardSchemaV1<unknown, OrderPayload> = {
  "~standard": {
    version: 1,
    vendor: "brew-buddy",
    validate(value) {
      const order = value as Partial<Record<keyof OrderPayload, unknown>> | null;
      if (typeof order !== "object" || order === null) {
        return { issues: [{ message: "expected an object" }] };
      }
      const issues: { message: string; path: string[] }[] = [];
      if (typeof order.drink !== "string") {
        issues.push({ message: "drink must be text", path: ["drink"] });
      }
      if (order.size !== "S" && order.size !== "M" && order.size !== "L") {
        issues.push({ message: "size must be S, M or L", path: ["size"] });
      }
      if (typeof order.shots !== "number") {
        issues.push({ message: "shots must be a number", path: ["shots"] });
      }
      if (issues.length > 0) {
        return { issues };
      }
      return { value: order as OrderPayload };
    },
  },
};

/** One line of an order, built from a row: the entry converter of a registered table type. */
export class OrderLine {
  constructor(
    readonly drink: string,
    readonly size: string,
    readonly shots: number
  ) {}

  get label(): string {
    return `${this.shots}x ${this.drink} (${this.size})`;
  }
}

export const orderLine = defineTableType({
  name: "orderLine",
  columns: { drink: "string", size: "word", shots: "int" },
  entry: (row) => new OrderLine(row.drink, row.size, row.shots),
});

/** A headerless table: one row per point. */
export const coordinates = defineTableType({
  name: "coordinates",
  row: ([lat, lon]) => ({ lat: Number(lat), lon: Number(lon) }),
});

/** The whole table as one value. */
export const priceBoard = defineTableType({
  name: "priceBoard",
  table: (table) => new Map(Object.entries(table.hashesBy())),
});

/** A doc string with a content type and a schema. */
export const orderJson = defineDocStringType({
  name: "orderJson",
  contentType: "json",
  schema: OrderPayloadSchema,
});

/** A doc string converted by a function. */
export const receipt = defineDocStringType({
  name: "receipt",
  transformer: (content) => {
    const lines = content.split("\n").map((line) => line.trim());
    return { lines, total: lines.length };
  },
});
