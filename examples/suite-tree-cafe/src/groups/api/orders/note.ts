import type { StandardSchemaV1 } from "@autometa/autometa/gherkin";

/** A note a customer leaves with an order. */
export interface OrderNote {
  readonly for: string;
  readonly text: string;
}

/**
 * `{ "for": "Maya", "text": "extra hot" }` as a Standard Schema. Autometa takes any Standard Schema (zod, valibot, a
 * hand-written one like this) and depends on none of them.
 */
export const orderNote: StandardSchemaV1<unknown, OrderNote> = {
  "~standard": {
    version: 1,
    vendor: "cafe",
    validate(value) {
      const note = value as Partial<Record<keyof OrderNote, unknown>> | null;
      if (typeof note !== "object" || note === null) {
        return { issues: [{ message: "expected an object" }] };
      }
      const issues: { message: string; path: string[] }[] = [];
      if (typeof note.for !== "string") {
        issues.push({ message: "for must be text", path: ["for"] });
      }
      if (typeof note.text !== "string") {
        issues.push({ message: "text must be text", path: ["text"] });
      }
      return issues.length > 0 ? { issues } : { value: note as unknown as OrderNote };
    },
  },
};
