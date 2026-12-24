// The "user code" of the benchmark: compiled by esbuild with an inline source map, as the cli compiles a step file.
type Ensure = (value: unknown) => {
  toBe(expected: unknown): unknown;
  toEqual(expected: unknown): unknown;
  prop(key: string): unknown;
};

const order = { a: 1 };

export const cases: Record<string, (ensure: Ensure, times: number) => void> = {
  "toBe(200), passing": (ensure, times) => {
    for (let index = 0; index < times; index += 1) {
      ensure(200).toBe(200);
    }
  },
  "toEqual({a:1}), passing": (ensure, times) => {
    for (let index = 0; index < times; index += 1) {
      ensure(order).toEqual({ a: 1 });
    }
  },
  'prop("a") guard, passing': (ensure, times) => {
    for (let index = 0; index < times; index += 1) {
      ensure(order).prop("a");
    }
  },
  "toBe(2), failing": (ensure, times) => {
    for (let index = 0; index < times; index += 1) {
      try {
        ensure(1).toBe(2);
      } catch {
        // The failure is what is timed.
      }
    }
  },
};
