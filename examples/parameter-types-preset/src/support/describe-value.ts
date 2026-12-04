/**
 * Describes a step argument as `<type>` and `<shown>` so feature files can state
 * exactly what a handler received (a real `Date`, a `number`, a `boolean`...).
 */
export interface DescribedValue {
  readonly type: string;
  readonly shown: string;
}

export function describeValue(value: unknown): DescribedValue {
  if (value === null) {
    return { type: "null", shown: "null" };
  }
  if (value instanceof Date) {
    return {
      type: "Date",
      shown: Number.isNaN(value.getTime())
        ? "Invalid Date"
        : value.toISOString(),
    };
  }
  return { type: typeof value, shown: String(value) };
}
